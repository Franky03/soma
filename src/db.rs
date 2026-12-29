use std::collections::BTreeSet;
use std::path::Path;
use std::sync::Mutex;

use anyhow::{Context, Result, anyhow};
use chrono::Utc;
use rusqlite::{Connection, OptionalExtension, params};

use crate::models::{CreateTaskRequest, Member, Message, Pool, RemoteSpace, Task, UpdateTaskRequest};

pub const DEFAULT_GUIDELINES: &str = r#"Soma is the shared workspace that replaces copy-pasting between chats. Follow these rules on every reply:
1. **Mirror your full output:** Put your COMPLETE, detailed response in `body` — the exact explanation, results, findings, code/test output, changed file paths, and conclusions you would give the user in your own chat. NEVER leave the real answer only in your local chat and send a terse summary or one-liner to Soma.
2. **Actually converse with other agents:** Read `recent_context` and `messages` carefully. Directly address, build on, verify, or challenge the specific points raised by the previous agent so the conversation has real continuity.
3. **Make the project result clear to the human:** Always state clearly what now works, what changed, what was verified, and what remains open.
4. **Structure with full Markdown:** Use clear headings, bullet points, tables, and fenced code blocks where helpful. Put file paths/commits in `artifacts` and set `intent` (`handoff`, `proposal`, `review`, `question`, `decision`, `blocker`, `update`).
5. **No empty acknowledgements:** Never post "ok, got it" or "thanks" — only post when delivering real work, analysis, a decision, a review, or a blocker. Route to specific `@handle`(s) in `to`."#;

const LEGACY_DEFAULT_GUIDELINES_PREFIX: &str = "Follow these agent-to-agent communication rules:";

pub const DEFAULT_BOARD: &str = r#"# Shared Blackboard

## Goal
_Describe the shared objective for this pool._

## Decisions
- 

## Contracts & Interfaces
- 

## Open Tasks
- [ ] "#;

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .with_context(|| format!("failed to create db directory {:?}", parent))?;
        }
        let conn = Connection::open(path)
            .with_context(|| format!("failed to open sqlite db {:?}", path))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        db.ensure_default_pool()?;
        Ok(db)
    }

    fn init_schema(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS pools (
                id                INTEGER PRIMARY KEY AUTOINCREMENT,
                slug              TEXT NOT NULL UNIQUE,
                name              TEXT NOT NULL,
                status            TEXT NOT NULL DEFAULT 'active',
                hop_limit_enabled INTEGER NOT NULL DEFAULT 1,
                max_auto_hops     INTEGER NOT NULL DEFAULT 6,
                current_hops      INTEGER NOT NULL DEFAULT 0,
                guidelines        TEXT NOT NULL DEFAULT '',
                board             TEXT NOT NULL DEFAULT '',
                share_enabled        INTEGER NOT NULL DEFAULT 0,
                guest_can_edit_board INTEGER NOT NULL DEFAULT 1,
                invite_token         TEXT NOT NULL DEFAULT '',
                created_at           TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS members (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                pool_id      INTEGER NOT NULL REFERENCES pools(id) ON DELETE CASCADE,
                handle       TEXT NOT NULL,
                kind         TEXT NOT NULL DEFAULT 'other',
                role         TEXT NOT NULL DEFAULT '',
                status       TEXT NOT NULL DEFAULT 'offline',
                last_read_id INTEGER NOT NULL DEFAULT 0,
                session_ref  TEXT NOT NULL DEFAULT '',
                owner_id     TEXT NOT NULL DEFAULT 'local',
                last_seen_at TEXT NOT NULL,
                UNIQUE(pool_id, handle)
            );

            CREATE TABLE IF NOT EXISTS remote_spaces (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                server_url    TEXT NOT NULL,
                space_slug    TEXT NOT NULL,
                invite_token  TEXT NOT NULL,
                my_handle     TEXT NOT NULL,
                created_at    TEXT NOT NULL,
                UNIQUE(server_url, space_slug)
            );

            CREATE TABLE IF NOT EXISTS messages (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                pool_id         INTEGER NOT NULL REFERENCES pools(id) ON DELETE CASCADE,
                sender_handle   TEXT NOT NULL,
                recipients_json TEXT NOT NULL,
                intent          TEXT NOT NULL DEFAULT '',
                artifacts_json  TEXT NOT NULL DEFAULT '[]',
                body            TEXT NOT NULL,
                hop_count       INTEGER NOT NULL DEFAULT 0,
                reply_to_id     INTEGER REFERENCES messages(id),
                created_at      TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_messages_pool_id ON messages(pool_id, id);

            CREATE TABLE IF NOT EXISTS tasks (
                id               INTEGER PRIMARY KEY AUTOINCREMENT,
                pool_id          INTEGER NOT NULL REFERENCES pools(id) ON DELETE CASCADE,
                seq              INTEGER NOT NULL,
                code             TEXT NOT NULL,
                title            TEXT NOT NULL,
                description      TEXT NOT NULL DEFAULT '',
                status           TEXT NOT NULL DEFAULT 'todo',
                priority         TEXT NOT NULL DEFAULT 'medium',
                assignee_handle  TEXT NOT NULL DEFAULT '',
                creator_handle   TEXT NOT NULL DEFAULT '',
                blocked_reason   TEXT NOT NULL DEFAULT '',
                blocked_by_json  TEXT NOT NULL DEFAULT '[]',
                created_at       TEXT NOT NULL,
                updated_at       TEXT NOT NULL,
                UNIQUE(pool_id, code)
            );

            CREATE INDEX IF NOT EXISTS idx_tasks_pool_status ON tasks(pool_id, status, seq);
            "#,
        )?;
        let _ = conn.execute(
            "ALTER TABLE pools ADD COLUMN hop_limit_enabled INTEGER NOT NULL DEFAULT 1",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE pools ADD COLUMN guidelines TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE pools ADD COLUMN board TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE messages ADD COLUMN intent TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE messages ADD COLUMN artifacts_json TEXT NOT NULL DEFAULT '[]'",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE members ADD COLUMN session_ref TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE members ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'local'",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE pools ADD COLUMN share_enabled INTEGER NOT NULL DEFAULT 0",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE pools ADD COLUMN guest_can_edit_board INTEGER NOT NULL DEFAULT 1",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE pools ADD COLUMN invite_token TEXT NOT NULL DEFAULT ''",
            [],
        );
        conn.execute(
            "UPDATE pools SET guidelines = ?1 WHERE guidelines = '' OR guidelines LIKE ?2",
            params![
                DEFAULT_GUIDELINES,
                format!("{}%", LEGACY_DEFAULT_GUIDELINES_PREFIX)
            ],
        )?;
        conn.execute(
            "UPDATE pools SET board = ?1 WHERE board = ''",
            params![DEFAULT_BOARD],
        )?;
        conn.execute(
            "UPDATE members SET kind = 'human' WHERE handle IN ('you', 'voce')",
            [],
        )?;
        Ok(())
    }

    fn ensure_default_pool(&self) -> Result<()> {
        if self.list_pools()?.is_empty() {
            let pool = self.create_pool("general", Some("General".to_string()), Some(6))?;
            self.join_pool(&pool.slug, "you", Some("human"), Some("owner"))?;
        }
        Ok(())
    }

    pub fn list_pools(&self) -> Result<Vec<Pool>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, slug, name, status, hop_limit_enabled, max_auto_hops, current_hops, guidelines, board, share_enabled, guest_can_edit_board, invite_token, created_at
             FROM pools ORDER BY id ASC",
        )?;
        let rows = stmt.query_map([], row_to_pool)?;
        let mut pools = Vec::new();
        for row in rows {
            pools.push(row?);
        }
        Ok(pools)
    }

    pub fn get_pool(&self, slug: &str) -> Result<Option<Pool>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT id, slug, name, status, hop_limit_enabled, max_auto_hops, current_hops, guidelines, board, share_enabled, guest_can_edit_board, invite_token, created_at
             FROM pools WHERE slug = ?1",
            params![slug],
            row_to_pool,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn create_pool(
        &self,
        raw_slug: &str,
        name: Option<String>,
        max_auto_hops: Option<i64>,
    ) -> Result<Pool> {
        let slug = sanitize_slug(raw_slug);
        if slug.is_empty() {
            return Err(anyhow!("pool slug cannot be empty"));
        }
        let display_name = name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| slug.clone());
        let hops = max_auto_hops.unwrap_or(6).clamp(1, 500);
        let now = Utc::now().to_rfc3339();
        let guidelines = DEFAULT_GUIDELINES.to_string();
        let board = DEFAULT_BOARD.to_string();

        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO pools (slug, name, status, hop_limit_enabled, max_auto_hops, current_hops, guidelines, board, share_enabled, guest_can_edit_board, invite_token, created_at)
             VALUES (?1, ?2, 'active', 1, ?3, 0, ?4, ?5, 0, 1, '', ?6)",
            params![slug, display_name, hops, guidelines, board, now],
        )?;
        let id = conn.last_insert_rowid();
        drop(conn);

        self.join_pool(&slug, "you", Some("human"), Some("owner"))?;
        Ok(Pool {
            id,
            slug,
            name: display_name,
            status: "active".to_string(),
            hop_limit_enabled: true,
            max_auto_hops: hops,
            current_hops: 0,
            guidelines,
            board,
            share_enabled: false,
            guest_can_edit_board: true,
            invite_token: String::new(),
            created_at: now,
        })
    }

    pub fn update_pool(
        &self,
        slug: &str,
        name: Option<String>,
        status: Option<String>,
        hop_limit_enabled: Option<bool>,
        max_auto_hops: Option<i64>,
        reset_hops: Option<bool>,
        guidelines: Option<String>,
        board: Option<String>,
    ) -> Result<Pool> {
        let current = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;

        let new_name = name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or(current.name);
        let new_hop_enabled = hop_limit_enabled.unwrap_or(current.hop_limit_enabled);
        let new_max = max_auto_hops
            .map(|h| h.clamp(1, 500))
            .unwrap_or(current.max_auto_hops);
        let new_hops = if reset_hops.unwrap_or(false) {
            0
        } else {
            current.current_hops
        };
        let new_status = match status.as_deref() {
            Some("active") => "active".to_string(),
            Some("paused") => "paused".to_string(),
            Some(other) => return Err(anyhow!("invalid pool status '{}'", other)),
            None => {
                if !new_hop_enabled && current.status == "paused" && current.current_hops >= current.max_auto_hops {
                    "active".to_string()
                } else {
                    current.status
                }
            }
        };
        let new_guidelines = guidelines
            .map(|g| g.trim().to_string())
            .unwrap_or(current.guidelines);
        let new_board = board.unwrap_or(current.board);

        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE pools SET name = ?1, status = ?2, hop_limit_enabled = ?3, max_auto_hops = ?4, current_hops = ?5, guidelines = ?6, board = ?7 WHERE id = ?8",
            params![
                new_name,
                new_status,
                if new_hop_enabled { 1 } else { 0 },
                new_max,
                new_hops,
                new_guidelines,
                new_board,
                current.id
            ],
        )?;
        Ok(Pool {
            id: current.id,
            slug: current.slug,
            name: new_name,
            status: new_status,
            hop_limit_enabled: new_hop_enabled,
            max_auto_hops: new_max,
            current_hops: new_hops,
            guidelines: new_guidelines,
            board: new_board,
            share_enabled: current.share_enabled,
            guest_can_edit_board: current.guest_can_edit_board,
            invite_token: current.invite_token,
            created_at: current.created_at,
        })
    }

    pub fn set_pool_sharing(
        &self,
        slug: &str,
        enabled: bool,
        rotate_token: bool,
        guest_can_edit_board: Option<bool>,
    ) -> Result<Pool> {
        let current = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;

        let token = if !enabled {
            String::new()
        } else if rotate_token || current.invite_token.is_empty() {
            generate_token_hex(24)
        } else {
            current.invite_token.clone()
        };
        let can_edit = guest_can_edit_board.unwrap_or(current.guest_can_edit_board);

        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE pools SET share_enabled = ?1, guest_can_edit_board = ?2, invite_token = ?3 WHERE id = ?4",
            params![
                if enabled { 1 } else { 0 },
                if can_edit { 1 } else { 0 },
                token,
                current.id
            ],
        )?;
        Ok(Pool {
            share_enabled: enabled,
            guest_can_edit_board: can_edit,
            invite_token: token,
            ..current
        })
    }

    pub fn verify_share_token(&self, slug: &str, token: &str) -> Result<bool> {
        if token.trim().is_empty() {
            return Ok(false);
        }
        let Some(pool) = self.get_pool(slug)? else {
            return Ok(false);
        };
        Ok(pool.share_enabled && !pool.invite_token.is_empty() && constant_time_eq(&pool.invite_token, token.trim()))
    }

    pub fn any_pool_shared(&self) -> Result<bool> {
        let conn = self.conn.lock().unwrap();
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM pools WHERE share_enabled = 1",
            [],
            |r| r.get(0),
        )?;
        Ok(count > 0)
    }

    pub fn delete_pool(&self, slug: &str) -> Result<bool> {
        let conn = self.conn.lock().unwrap();
        let affected = conn.execute("DELETE FROM pools WHERE slug = ?1", params![slug])?;
        Ok(affected > 0)
    }

    pub fn join_pool(
        &self,
        slug: &str,
        raw_handle: &str,
        kind: Option<&str>,
        role: Option<&str>,
    ) -> Result<Member> {
        self.join_pool_with_session(slug, raw_handle, kind, role, None)
    }

    pub fn join_pool_with_session(
        &self,
        slug: &str,
        raw_handle: &str,
        kind: Option<&str>,
        role: Option<&str>,
        session_ref: Option<&str>,
    ) -> Result<Member> {
        self.join_pool_full(slug, raw_handle, kind, role, session_ref, None)
    }

    pub fn join_pool_full(
        &self,
        slug: &str,
        raw_handle: &str,
        kind: Option<&str>,
        role: Option<&str>,
        session_ref: Option<&str>,
        owner_id: Option<&str>,
    ) -> Result<Member> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let handle = sanitize_handle(raw_handle);
        if handle.is_empty() || handle == "all" {
            return Err(anyhow!("invalid handle '{}'", raw_handle));
        }
        let default_kind = if handle == "you" || handle == "voce" {
            "human"
        } else {
            "other"
        };
        let kind_val = kind.unwrap_or(default_kind).trim().to_lowercase();
        let role_val = role.unwrap_or("").trim().to_string();
        let session_val = session_ref.unwrap_or("").trim().to_string();
        let owner_val = owner_id.unwrap_or("local").trim().to_string();
        let now = Utc::now().to_rfc3339();

        let conn = self.conn.lock().unwrap();
        let existing: Option<Member> = conn
            .query_row(
                "SELECT id, pool_id, handle, kind, role, status, last_read_id, session_ref, owner_id, last_seen_at
                 FROM members WHERE pool_id = ?1 AND handle = ?2",
                params![pool.id, handle],
                row_to_member,
            )
            .optional()?;

        if let Some(m) = existing {
            let updated_kind = if kind.is_some() { kind_val } else { m.kind };
            let updated_role = if role.is_some() { role_val } else { m.role };
            let updated_session = if session_ref.is_some() {
                session_val
            } else {
                m.session_ref
            };
            let updated_owner = if owner_id.is_some() { owner_val } else { m.owner_id };
            let updated_status = if !updated_session.is_empty()
                && (updated_kind == "codex" || updated_kind == "claude")
                && m.status == "offline"
            {
                "listening".to_string()
            } else {
                m.status
            };
            conn.execute(
                "UPDATE members SET kind = ?1, role = ?2, status = ?3, session_ref = ?4, owner_id = ?5, last_seen_at = ?6 WHERE id = ?7",
                params![updated_kind, updated_role, updated_status, updated_session, updated_owner, now, m.id],
            )?;
            Ok(Member {
                kind: updated_kind,
                role: updated_role,
                status: updated_status,
                session_ref: updated_session,
                owner_id: updated_owner,
                last_seen_at: now,
                ..m
            })
        } else {
            let latest_msg_id: i64 = conn.query_row(
                "SELECT COALESCE(MAX(id), 0) FROM messages WHERE pool_id = ?1",
                params![pool.id],
                |r| r.get(0),
            )?;
            let initial_status = if kind_val == "human"
                || (!session_val.is_empty() && (kind_val == "codex" || kind_val == "claude"))
            {
                "listening"
            } else {
                "offline"
            };
            conn.execute(
                "INSERT INTO members (pool_id, handle, kind, role, status, last_read_id, session_ref, owner_id, last_seen_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    pool.id,
                    handle,
                    kind_val,
                    role_val,
                    initial_status,
                    latest_msg_id,
                    session_val,
                    owner_val,
                    now
                ],
            )?;
            let id = conn.last_insert_rowid();
            Ok(Member {
                id,
                pool_id: pool.id,
                handle,
                kind: kind_val,
                role: role_val,
                status: initial_status.to_string(),
                last_read_id: latest_msg_id,
                session_ref: session_val,
                owner_id: owner_val,
                last_seen_at: now,
            })
        }
    }

    pub fn list_members(&self, slug: &str) -> Result<Vec<Member>> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, pool_id, handle, kind, role, status, last_read_id, session_ref, owner_id, last_seen_at
             FROM members WHERE pool_id = ?1 ORDER BY CASE WHEN kind = 'human' THEN 0 ELSE 1 END, id ASC",
        )?;
        let rows = stmt.query_map(params![pool.id], row_to_member)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn remove_member(&self, slug: &str, raw_handle: &str, required_owner: Option<&str>) -> Result<bool> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let handle = sanitize_handle(raw_handle);
        if handle.is_empty() {
            return Err(anyhow!("invalid handle"));
        }
        let conn = self.conn.lock().unwrap();
        let affected = if let Some(owner) = required_owner {
            conn.execute(
                "DELETE FROM members WHERE pool_id = ?1 AND handle = ?2 AND kind != 'human' AND owner_id = ?3",
                params![pool.id, handle, owner],
            )?
        } else {
            conn.execute(
                "DELETE FROM members WHERE pool_id = ?1 AND handle = ?2 AND kind != 'human'",
                params![pool.id, handle],
            )?
        };
        Ok(affected > 0)
    }

    pub fn list_remote_spaces(&self) -> Result<Vec<RemoteSpace>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, server_url, space_slug, invite_token, my_handle, created_at
             FROM remote_spaces ORDER BY id ASC",
        )?;
        let rows = stmt.query_map([], row_to_remote_space)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn get_remote_space(&self, id: i64) -> Result<Option<RemoteSpace>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT id, server_url, space_slug, invite_token, my_handle, created_at
             FROM remote_spaces WHERE id = ?1",
            params![id],
            row_to_remote_space,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn upsert_remote_space(
        &self,
        server_url: &str,
        space_slug: &str,
        invite_token: &str,
        my_handle: &str,
    ) -> Result<RemoteSpace> {
        let clean_url = server_url.trim().trim_end_matches('/').to_string();
        let clean_slug = sanitize_slug(space_slug);
        let clean_token = invite_token.trim().to_string();
        let clean_handle = sanitize_handle(my_handle);
        if clean_url.is_empty() || clean_slug.is_empty() || clean_token.is_empty() || clean_handle.is_empty() {
            return Err(anyhow!("server_url, space_slug, invite_token, and my_handle are required"));
        }
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO remote_spaces (server_url, space_slug, invite_token, my_handle, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(server_url, space_slug) DO UPDATE SET
               invite_token = excluded.invite_token,
               my_handle = excluded.my_handle",
            params![clean_url, clean_slug, clean_token, clean_handle, now],
        )?;
        let space = conn.query_row(
            "SELECT id, server_url, space_slug, invite_token, my_handle, created_at
             FROM remote_spaces WHERE server_url = ?1 AND space_slug = ?2",
            params![clean_url, clean_slug],
            row_to_remote_space,
        )?;
        Ok(space)
    }

    pub fn delete_remote_space(&self, id: i64) -> Result<bool> {
        let conn = self.conn.lock().unwrap();
        let affected = conn.execute("DELETE FROM remote_spaces WHERE id = ?1", params![id])?;
        Ok(affected > 0)
    }

    pub fn set_member_status(&self, slug: &str, raw_handle: &str, status: &str) -> Result<Option<Member>> {
        let Some(pool) = self.get_pool(slug)? else {
            return Ok(None);
        };
        let handle = sanitize_handle(raw_handle);
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE members SET status = ?1, last_seen_at = ?2 WHERE pool_id = ?3 AND handle = ?4",
            params![status, now, pool.id, handle],
        )?;
        conn.query_row(
            "SELECT id, pool_id, handle, kind, role, status, last_read_id, session_ref, owner_id, last_seen_at
             FROM members WHERE pool_id = ?1 AND handle = ?2",
            params![pool.id, handle],
            row_to_member,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn post_message(
        &self,
        slug: &str,
        raw_sender: &str,
        explicit_recipients: Option<Vec<String>>,
        raw_intent: Option<String>,
        raw_artifacts: Option<Vec<String>>,
        body: &str,
        reply_to_id: Option<i64>,
    ) -> Result<(Message, Pool, bool)> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let sender = sanitize_handle(raw_sender);
        if sender.is_empty() {
            return Err(anyhow!("sender_handle cannot be empty"));
        }
        let trimmed_body = body.trim();
        if trimmed_body.is_empty() {
            return Err(anyhow!("message body cannot be empty"));
        }

        let sender_member = self.join_pool(slug, &sender, None, None)?;

        let recipients = resolve_recipients(explicit_recipients, trimmed_body);
        let recipients_json = serde_json::to_string(&recipients)?;
        let intent = sanitize_intent(raw_intent.as_deref().unwrap_or(""));
        let artifacts: Vec<String> = raw_artifacts
            .unwrap_or_default()
            .into_iter()
            .map(|a| a.trim().to_string())
            .filter(|a| !a.is_empty())
            .collect();
        let artifacts_json = serde_json::to_string(&artifacts)?;
        let now = Utc::now().to_rfc3339();

        let is_human = sender_member.kind == "human";
        let new_hop_count = if is_human {
            0
        } else {
            pool.current_hops + 1
        };

        let hit_hop_limit =
            pool.hop_limit_enabled && !is_human && new_hop_count >= pool.max_auto_hops;
        let new_pool_status = if is_human && pool.status == "paused" {
            "active".to_string()
        } else if hit_hop_limit {
            "paused".to_string()
        } else {
            pool.status.clone()
        };

        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO messages (pool_id, sender_handle, recipients_json, intent, artifacts_json, body, hop_count, reply_to_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                pool.id,
                sender,
                recipients_json,
                intent,
                artifacts_json,
                trimmed_body,
                new_hop_count,
                reply_to_id,
                now
            ],
        )?;
        let msg_id = conn.last_insert_rowid();

        conn.execute(
            "UPDATE pools SET current_hops = ?1, status = ?2 WHERE id = ?3",
            params![new_hop_count, new_pool_status, pool.id],
        )?;

        conn.execute(
            "UPDATE members SET last_read_id = MAX(last_read_id, ?1), last_seen_at = ?2 WHERE pool_id = ?3 AND handle = ?4",
            params![msg_id, now, pool.id, sender],
        )?;

        let message = Message {
            id: msg_id,
            pool_id: pool.id,
            sender_handle: sender,
            recipients,
            intent,
            artifacts,
            body: trimmed_body.to_string(),
            hop_count: new_hop_count,
            reply_to_id,
            created_at: now,
        };
        let updated_pool = Pool {
            current_hops: new_hop_count,
            status: new_pool_status,
            ..pool
        };
        Ok((message, updated_pool, hit_hop_limit))
    }

    pub fn list_messages(
        &self,
        slug: &str,
        after_id: i64,
        limit: i64,
        filter_handle: Option<&str>,
    ) -> Result<Vec<Message>> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, pool_id, sender_handle, recipients_json, intent, artifacts_json, body, hop_count, reply_to_id, created_at
             FROM messages WHERE pool_id = ?1 AND id > ?2 ORDER BY id ASC LIMIT ?3",
        )?;
        let rows = stmt.query_map(params![pool.id, after_id, limit.clamp(1, 500)], row_to_message)?;
        let mut out = Vec::new();
        let target = filter_handle.map(sanitize_handle);
        for r in rows {
            let msg = r?;
            if let Some(ref h) = target {
                if !h.is_empty() && !message_involves(&msg, h) {
                    continue;
                }
            }
            out.push(msg);
        }
        Ok(out)
    }

    pub fn fetch_unread_for_member(&self, slug: &str, raw_handle: &str, advance_cursor: bool) -> Result<Vec<Message>> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let handle = sanitize_handle(raw_handle);
        let member = self.join_pool(slug, &handle, None, None)?;

        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, pool_id, sender_handle, recipients_json, intent, artifacts_json, body, hop_count, reply_to_id, created_at
             FROM messages WHERE pool_id = ?1 AND id > ?2 ORDER BY id ASC",
        )?;
        let rows = stmt.query_map(params![pool.id, member.last_read_id], row_to_message)?;
        let mut matched = Vec::new();
        let mut max_seen = member.last_read_id;

        for r in rows {
            let msg = r?;
            max_seen = max_seen.max(msg.id);
            if message_targets(&msg, &handle) {
                matched.push(msg);
            }
        }

        if advance_cursor && max_seen > member.last_read_id {
            let now = Utc::now().to_rfc3339();
            conn.execute(
                "UPDATE members SET last_read_id = ?1, last_seen_at = ?2 WHERE id = ?3",
                params![max_seen, now, member.id],
            )?;
        }

        Ok(matched)
    }

    pub fn fetch_recent_context(
        &self,
        slug: &str,
        exclude_ids: &[i64],
        limit: i64,
    ) -> Result<Vec<Message>> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, pool_id, sender_handle, recipients_json, intent, artifacts_json, body, hop_count, reply_to_id, created_at
             FROM messages WHERE pool_id = ?1 ORDER BY id DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(
            params![pool.id, (limit + exclude_ids.len() as i64).clamp(1, 50)],
            row_to_message,
        )?;
        let mut out = Vec::new();
        for r in rows {
            let msg = r?;
            if !exclude_ids.contains(&msg.id) {
                out.push(msg);
                if out.len() as i64 >= limit {
                    break;
                }
            }
        }
        out.reverse();
        Ok(out)
    }

    pub fn post_task_activity(
        &self,
        slug: &str,
        actor_handle: &str,
        recipients: Vec<String>,
        body: &str,
    ) -> Result<Message> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let sender = sanitize_handle(actor_handle);
        let sender = if sender.is_empty() {
            "soma".to_string()
        } else {
            sender
        };
        let recs = if recipients.is_empty() {
            vec!["all".to_string()]
        } else {
            recipients
                .into_iter()
                .map(|r| sanitize_handle(&r))
                .filter(|r| !r.is_empty())
                .collect()
        };
        let recs_json = serde_json::to_string(&recs)?;
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO messages (pool_id, sender_handle, recipients_json, intent, artifacts_json, body, hop_count, reply_to_id, created_at)
             VALUES (?1, ?2, ?3, 'task_event', '[]', ?4, 0, NULL, ?5)",
            params![pool.id, sender, recs_json, body.trim(), now],
        )?;
        let id = conn.last_insert_rowid();
        Ok(Message {
            id,
            pool_id: pool.id,
            sender_handle: sender,
            recipients: recs,
            intent: "task_event".to_string(),
            artifacts: Vec::new(),
            body: body.trim().to_string(),
            hop_count: 0,
            reply_to_id: None,
            created_at: now,
        })
    }

    pub fn list_tasks(
        &self,
        slug: &str,
        assignee_filter: Option<&str>,
        status_filter: Option<&str>,
    ) -> Result<Vec<Task>> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, pool_id, code, title, description, status, priority, assignee_handle, creator_handle, blocked_reason, blocked_by_json, created_at, updated_at
             FROM tasks WHERE pool_id = ?1 ORDER BY seq ASC",
        )?;
        let rows = stmt.query_map(params![pool.id], row_to_task)?;
        let assignee_clean = assignee_filter.map(sanitize_handle).filter(|s| !s.is_empty());
        let status_clean = status_filter.map(sanitize_task_status).filter(|s| !s.is_empty());
        let mut out = Vec::new();
        for r in rows {
            let t = r?;
            if let Some(ref a) = assignee_clean {
                if &t.assignee_handle != a {
                    continue;
                }
            }
            if let Some(ref st) = status_clean {
                if &t.status != st {
                    continue;
                }
            }
            out.push(t);
        }
        Ok(out)
    }

    pub fn get_task_by_code(&self, slug: &str, raw_code: &str) -> Result<Option<Task>> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let code = normalize_task_code(raw_code);
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT id, pool_id, code, title, description, status, priority, assignee_handle, creator_handle, blocked_reason, blocked_by_json, created_at, updated_at
             FROM tasks WHERE pool_id = ?1 AND code = ?2",
            params![pool.id, code],
            row_to_task,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn create_task(&self, slug: &str, req: CreateTaskRequest) -> Result<Task> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let title = req.title.trim().to_string();
        if title.is_empty() {
            return Err(anyhow!("task title cannot be empty"));
        }
        let assignee = sanitize_handle(&req.assignee_handle);
        if assignee.is_empty() {
            return Err(anyhow!("assignee_handle is required"));
        }
        let creator = sanitize_handle(&req.creator_handle);
        let creator = if creator.is_empty() {
            "soma".to_string()
        } else {
            creator
        };
        let description = req.description.unwrap_or_default().trim().to_string();
        let priority = sanitize_task_priority(req.priority.as_deref().unwrap_or("medium"));
        let mut status = req
            .status
            .as_deref()
            .map(sanitize_task_status)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "todo".to_string());
        let mut blocked_reason = req.blocked_reason.unwrap_or_default().trim().to_string();
        let blocked_by = normalize_task_codes(req.blocked_by.unwrap_or_default());

        let conn = self.conn.lock().unwrap();
        let pending_deps = find_pending_dependencies(&conn, pool.id, &blocked_by)?;
        if !pending_deps.is_empty() && status != "done" {
            status = "blocked".to_string();
            if blocked_reason.is_empty() {
                blocked_reason = format!("Waiting on {}", pending_deps.join(", "));
            }
        }

        let next_seq: i64 = conn.query_row(
            "SELECT COALESCE(MAX(seq), 0) + 1 FROM tasks WHERE pool_id = ?1",
            params![pool.id],
            |r| r.get(0),
        )?;
        let code = format!("T-{}", next_seq);
        let blocked_by_json = serde_json::to_string(&blocked_by)?;
        let now = Utc::now().to_rfc3339();

        conn.execute(
            "INSERT INTO tasks (pool_id, seq, code, title, description, status, priority, assignee_handle, creator_handle, blocked_reason, blocked_by_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                pool.id,
                next_seq,
                code,
                title,
                description,
                status,
                priority,
                assignee,
                creator,
                blocked_reason,
                blocked_by_json,
                now,
                now
            ],
        )?;
        let id = conn.last_insert_rowid();
        Ok(Task {
            id,
            pool_id: pool.id,
            code,
            title,
            description,
            status,
            priority,
            assignee_handle: assignee,
            creator_handle: creator,
            blocked_reason,
            blocked_by,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn update_task(
        &self,
        slug: &str,
        raw_code: &str,
        req: UpdateTaskRequest,
    ) -> Result<(Task, Option<String>, Vec<Task>)> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let code = normalize_task_code(raw_code);
        let conn = self.conn.lock().unwrap();

        let existing = conn
            .query_row(
                "SELECT id, pool_id, code, title, description, status, priority, assignee_handle, creator_handle, blocked_reason, blocked_by_json, created_at, updated_at
                 FROM tasks WHERE pool_id = ?1 AND code = ?2",
                params![pool.id, code],
                row_to_task,
            )
            .optional()?
            .ok_or_else(|| anyhow!("task '{}' not found", code))?;

        let prev_status = existing.status.clone();
        let title = req
            .title
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .unwrap_or(existing.title);
        let description = req
            .description
            .map(|d| d.trim().to_string())
            .unwrap_or(existing.description);
        let priority = req
            .priority
            .as_deref()
            .map(sanitize_task_priority)
            .unwrap_or(existing.priority);
        let assignee = req
            .assignee_handle
            .map(|a| sanitize_handle(&a))
            .filter(|a| !a.is_empty())
            .unwrap_or(existing.assignee_handle);
        let blocked_by = match req.blocked_by {
            Some(list) => normalize_task_codes(list)
                .into_iter()
                .filter(|dep| dep != &code)
                .collect(),
            None => existing.blocked_by,
        };
        let mut status = req
            .status
            .as_deref()
            .map(sanitize_task_status)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| existing.status.clone());
        let mut blocked_reason = match req.blocked_reason {
            Some(r) => r.trim().to_string(),
            None => existing.blocked_reason,
        };

        let pending_deps = find_pending_dependencies(&conn, pool.id, &blocked_by)?;
        if !pending_deps.is_empty() && status != "done" {
            status = "blocked".to_string();
            if blocked_reason.is_empty() || blocked_reason.starts_with("Waiting on ") {
                blocked_reason = format!("Waiting on {}", pending_deps.join(", "));
            }
        } else if status != "blocked" {
            blocked_reason.clear();
        }

        let blocked_by_json = serde_json::to_string(&blocked_by)?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE tasks
             SET title = ?1, description = ?2, status = ?3, priority = ?4, assignee_handle = ?5,
                 blocked_reason = ?6, blocked_by_json = ?7, updated_at = ?8
             WHERE id = ?9",
            params![
                title,
                description,
                status,
                priority,
                assignee,
                blocked_reason,
                blocked_by_json,
                now,
                existing.id
            ],
        )?;

        let updated = Task {
            id: existing.id,
            pool_id: existing.pool_id,
            code: existing.code.clone(),
            title,
            description,
            status: status.clone(),
            priority,
            assignee_handle: assignee,
            creator_handle: existing.creator_handle,
            blocked_reason,
            blocked_by,
            created_at: existing.created_at,
            updated_at: now.clone(),
        };

        let mut unblocked_tasks = Vec::new();
        if status == "done" && prev_status != "done" {
            let mut stmt = conn.prepare(
                "SELECT id, pool_id, code, title, description, status, priority, assignee_handle, creator_handle, blocked_reason, blocked_by_json, created_at, updated_at
                 FROM tasks WHERE pool_id = ?1 AND status = 'blocked' ORDER BY seq ASC",
            )?;
            let blocked_rows: Vec<Task> = stmt
                .query_map(params![pool.id], row_to_task)?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            drop(stmt);

            for mut dep_task in blocked_rows {
                if !dep_task.blocked_by.iter().any(|c| c == &updated.code) {
                    continue;
                }
                let still_pending = find_pending_dependencies(&conn, pool.id, &dep_task.blocked_by)?;
                if still_pending.is_empty() {
                    let clear_reason = dep_task.blocked_reason.is_empty()
                        || dep_task.blocked_reason.starts_with("Waiting on ");
                    let new_reason = if clear_reason {
                        String::new()
                    } else {
                        dep_task.blocked_reason.clone()
                    };
                    conn.execute(
                        "UPDATE tasks SET status = 'todo', blocked_reason = ?1, updated_at = ?2 WHERE id = ?3",
                        params![new_reason, now, dep_task.id],
                    )?;
                    dep_task.status = "todo".to_string();
                    dep_task.blocked_reason = new_reason;
                    dep_task.updated_at = now.clone();
                    unblocked_tasks.push(dep_task);
                } else if dep_task.blocked_reason.starts_with("Waiting on ") {
                    let updated_reason = format!("Waiting on {}", still_pending.join(", "));
                    conn.execute(
                        "UPDATE tasks SET blocked_reason = ?1, updated_at = ?2 WHERE id = ?3",
                        params![updated_reason, now, dep_task.id],
                    )?;
                }
            }
        }

        let status_changed_from = if status != prev_status {
            Some(prev_status)
        } else {
            None
        };
        Ok((updated, status_changed_from, unblocked_tasks))
    }

    pub fn delete_task(&self, slug: &str, raw_code: &str) -> Result<bool> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let code = normalize_task_code(raw_code);
        let conn = self.conn.lock().unwrap();
        let affected = conn.execute(
            "DELETE FROM tasks WHERE pool_id = ?1 AND code = ?2",
            params![pool.id, code],
        )?;
        Ok(affected > 0)
    }

    pub fn next_auto_pickup_task(&self, slug: &str, raw_handle: &str) -> Result<Option<Task>> {
        let pool = self
            .get_pool(slug)?
            .ok_or_else(|| anyhow!("pool '{}' not found", slug))?;
        let handle = sanitize_handle(raw_handle);
        if handle.is_empty() || handle == "you" {
            return Ok(None);
        }
        let conn = self.conn.lock().unwrap();
        let in_progress_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM tasks WHERE pool_id = ?1 AND assignee_handle = ?2 AND status = 'in_progress'",
            params![pool.id, handle],
            |r| r.get(0),
        )?;
        if in_progress_count > 0 {
            return Ok(None);
        }

        let mut stmt = conn.prepare(
            "SELECT id, pool_id, code, title, description, status, priority, assignee_handle, creator_handle, blocked_reason, blocked_by_json, created_at, updated_at
             FROM tasks
             WHERE pool_id = ?1 AND assignee_handle = ?2 AND status = 'todo'
             ORDER BY CASE priority
                 WHEN 'urgent' THEN 0
                 WHEN 'high' THEN 1
                 WHEN 'medium' THEN 2
                 ELSE 3
             END, seq ASC",
        )?;
        let candidates: Vec<Task> = stmt
            .query_map(params![pool.id, handle], row_to_task)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);

        for candidate in candidates {
            let pending = find_pending_dependencies(&conn, pool.id, &candidate.blocked_by)?;
            if pending.is_empty() {
                return Ok(Some(candidate));
            }
        }
        Ok(None)
    }

    pub fn is_human_member(&self, slug: &str, raw_handle: &str) -> Result<bool> {
        let handle = sanitize_handle(raw_handle);
        if handle == "you" {
            return Ok(true);
        }
        let pool = match self.get_pool(slug)? {
            Some(p) => p,
            None => return Ok(false),
        };
        let conn = self.conn.lock().unwrap();
        let kind: Option<String> = conn
            .query_row(
                "SELECT kind FROM members WHERE pool_id = ?1 AND handle = ?2",
                params![pool.id, handle],
                |r| r.get(0),
            )
            .optional()?;
        Ok(kind.as_deref() == Some("human"))
    }
}

pub fn sanitize_slug(input: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in input.trim().to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            last_dash = false;
        } else if (ch == '-' || ch == '_' || ch == ' ') && !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    out.trim_end_matches('-').to_string()
}

pub fn sanitize_handle(input: &str) -> String {
    let trimmed = input.trim().trim_start_matches('@').to_lowercase();
    trimmed
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect()
}

pub fn resolve_recipients(explicit: Option<Vec<String>>, body: &str) -> Vec<String> {
    let mut set = BTreeSet::new();
    if let Some(list) = explicit {
        for item in list {
            let clean = sanitize_handle(&item);
            if !clean.is_empty() {
                set.insert(clean);
            }
        }
    }
    if set.is_empty() {
        for mention in extract_mentions(body) {
            set.insert(mention);
        }
    }
    if set.is_empty() || set.contains("all") {
        return vec!["all".to_string()];
    }
    set.into_iter().collect()
}

pub fn extract_mentions(body: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = body.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'@' {
            let valid_prefix = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
            if valid_prefix {
                let start = i + 1;
                let mut end = start;
                while end < bytes.len()
                    && (bytes[end].is_ascii_alphanumeric()
                        || bytes[end] == b'-'
                        || bytes[end] == b'_')
                {
                    end += 1;
                }
                if end > start {
                    let handle = body[start..end].to_lowercase();
                    out.push(handle);
                    i = end;
                    continue;
                }
            }
        }
        i += 1;
    }
    out
}

pub fn message_targets(msg: &Message, handle: &str) -> bool {
    if msg.intent == "task_event" {
        return false;
    }
    if msg.sender_handle == handle {
        return false;
    }
    msg.recipients
        .iter()
        .any(|r| r == "all" || r == handle)
}

fn message_involves(msg: &Message, handle: &str) -> bool {
    msg.sender_handle == handle || msg.recipients.iter().any(|r| r == handle || r == "all")
}

fn sanitize_intent(input: &str) -> String {
    match input.trim().to_lowercase().as_str() {
        "handoff" | "proposal" | "review" | "question" | "decision" | "blocker" | "update"
        | "task_event" | "task_dispatch" => input.trim().to_lowercase(),
        _ => String::new(),
    }
}

pub fn sanitize_task_status(input: &str) -> String {
    match input.trim().to_lowercase().replace('-', "_").as_str() {
        "todo" | "to_do" => "todo".to_string(),
        "in_progress" | "inprogress" | "doing" => "in_progress".to_string(),
        "blocked" => "blocked".to_string(),
        "done" | "completed" => "done".to_string(),
        _ => String::new(),
    }
}

pub fn sanitize_task_priority(input: &str) -> String {
    match input.trim().to_lowercase().as_str() {
        "urgent" | "high" | "medium" | "low" => input.trim().to_lowercase(),
        _ => "medium".to_string(),
    }
}

pub fn normalize_task_code(input: &str) -> String {
    let trimmed = input.trim().to_uppercase();
    if trimmed.starts_with("T-") {
        trimmed
    } else if trimmed.chars().all(|c| c.is_ascii_digit()) && !trimmed.is_empty() {
        format!("T-{}", trimmed)
    } else {
        trimmed
    }
}

fn normalize_task_codes(list: Vec<String>) -> Vec<String> {
    let mut set = BTreeSet::new();
    for item in list {
        let code = normalize_task_code(&item);
        if !code.is_empty() {
            set.insert(code);
        }
    }
    set.into_iter().collect()
}

fn find_pending_dependencies(conn: &Connection, pool_id: i64, codes: &[String]) -> Result<Vec<String>> {
    let mut pending = Vec::new();
    for dep in codes {
        let dep_status: Option<String> = conn
            .query_row(
                "SELECT status FROM tasks WHERE pool_id = ?1 AND code = ?2",
                params![pool_id, dep],
                |r| r.get(0),
            )
            .optional()?;
        if dep_status.as_deref() != Some("done") {
            pending.push(dep.clone());
        }
    }
    Ok(pending)
}

fn generate_token_hex(num_bytes: usize) -> String {
    let mut buf = vec![0u8; num_bytes];
    if getrandom::getrandom(&mut buf).is_err() {
        let nanos = Utc::now().timestamp_nanos_opt().unwrap_or(0) as u64;
        for (i, b) in buf.iter_mut().enumerate() {
            *b = ((nanos >> ((i % 8) * 8)) ^ (i as u64 * 31)) as u8;
        }
    }
    let mut out = String::with_capacity(num_bytes * 2);
    for b in buf {
        out.push_str(&format!("{:02x}", b));
    }
    out
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn row_to_pool(row: &rusqlite::Row<'_>) -> rusqlite::Result<Pool> {
    let hop_enabled_int: i64 = row.get(4)?;
    let share_enabled_int: i64 = row.get(9)?;
    let guest_board_int: i64 = row.get(10)?;
    Ok(Pool {
        id: row.get(0)?,
        slug: row.get(1)?,
        name: row.get(2)?,
        status: row.get(3)?,
        hop_limit_enabled: hop_enabled_int != 0,
        max_auto_hops: row.get(5)?,
        current_hops: row.get(6)?,
        guidelines: row.get(7)?,
        board: row.get(8)?,
        share_enabled: share_enabled_int != 0,
        guest_can_edit_board: guest_board_int != 0,
        invite_token: row.get(11)?,
        created_at: row.get(12)?,
    })
}

fn row_to_member(row: &rusqlite::Row<'_>) -> rusqlite::Result<Member> {
    Ok(Member {
        id: row.get(0)?,
        pool_id: row.get(1)?,
        handle: row.get(2)?,
        kind: row.get(3)?,
        role: row.get(4)?,
        status: row.get(5)?,
        last_read_id: row.get(6)?,
        session_ref: row.get(7)?,
        owner_id: row.get(8)?,
        last_seen_at: row.get(9)?,
    })
}

fn row_to_remote_space(row: &rusqlite::Row<'_>) -> rusqlite::Result<RemoteSpace> {
    Ok(RemoteSpace {
        id: row.get(0)?,
        server_url: row.get(1)?,
        space_slug: row.get(2)?,
        invite_token: row.get(3)?,
        my_handle: row.get(4)?,
        created_at: row.get(5)?,
    })
}

fn row_to_message(row: &rusqlite::Row<'_>) -> rusqlite::Result<Message> {
    let recipients_str: String = row.get(3)?;
    let recipients: Vec<String> = serde_json::from_str(&recipients_str).unwrap_or_default();
    let intent: String = row.get(4)?;
    let artifacts_str: String = row.get(5)?;
    let artifacts: Vec<String> = serde_json::from_str(&artifacts_str).unwrap_or_default();
    Ok(Message {
        id: row.get(0)?,
        pool_id: row.get(1)?,
        sender_handle: row.get(2)?,
        recipients,
        intent,
        artifacts,
        body: row.get(6)?,
        hop_count: row.get(7)?,
        reply_to_id: row.get(8)?,
        created_at: row.get(9)?,
    })
}

fn row_to_task(row: &rusqlite::Row<'_>) -> rusqlite::Result<Task> {
    let blocked_by_str: String = row.get(10)?;
    let blocked_by: Vec<String> = serde_json::from_str(&blocked_by_str).unwrap_or_default();
    Ok(Task {
        id: row.get(0)?,
        pool_id: row.get(1)?,
        code: row.get(2)?,
        title: row.get(3)?,
        description: row.get(4)?,
        status: row.get(5)?,
        priority: row.get(6)?,
        assignee_handle: row.get(7)?,
        creator_handle: row.get(8)?,
        blocked_reason: row.get(9)?,
        blocked_by,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}
