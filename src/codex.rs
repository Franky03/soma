use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Mutex;

use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

use crate::db::extract_mentions;
use crate::models::{CodexSessionInfo, Message, PoolEvent, PostMessageRequest};
use crate::server::{AppState, post_message_core};

pub struct CodexRunner {
    active_workers: Mutex<HashSet<(String, String)>>,
}

impl CodexRunner {
    pub fn new() -> Self {
        Self {
            active_workers: Mutex::new(HashSet::new()),
        }
    }

    pub fn notify_pool(&self, state: AppState, slug: String) {
        let Ok(Some(pool)) = state.db.get_pool(&slug) else {
            return;
        };
        if pool.status != "active" {
            return;
        }
        let Ok(members) = state.db.list_members(&slug) else {
            return;
        };

        for member in members {
            if member.kind != "codex" || member.session_ref.trim().is_empty() {
                continue;
            }
            let key = (slug.clone(), member.handle.clone());
            {
                let mut active = self.active_workers.lock().unwrap();
                if active.contains(&key) {
                    continue;
                }
                active.insert(key.clone());
            }

            let worker_state = state.clone();
            let worker_slug = slug.clone();
            let worker_handle = member.handle.clone();
            let session_ref = member.session_ref.clone();

            tokio::spawn(async move {
                run_agent_loop(worker_state.clone(), worker_slug.clone(), worker_handle.clone(), session_ref).await;
                let mut active = worker_state.codex.active_workers.lock().unwrap();
                active.remove(&(worker_slug, worker_handle));
            });
        }
    }
}

async fn run_agent_loop(state: AppState, slug: String, handle: String, mut session_ref: String) {
    loop {
        let Ok(Some(pool)) = state.db.get_pool(&slug) else {
            break;
        };
        if pool.status != "active" {
            set_status(&state, &slug, &handle, "listening");
            break;
        }

        let member_exists = state
            .db
            .list_members(&slug)
            .map(|list| list.iter().any(|m| m.handle == handle && !m.session_ref.is_empty()))
            .unwrap_or(false);
        if !member_exists {
            break;
        }

        let pending = match state.db.fetch_unread_for_member(&slug, &handle, true) {
            Ok(msgs) => msgs,
            Err(err) => {
                tracing::error!("codex runner failed reading unread for @{}: {}", handle, err);
                break;
            }
        };

        if pending.is_empty() {
            set_status(&state, &slug, &handle, "listening");
            break;
        }

        set_status(&state, &slug, &handle, "working");

        let exclude_ids: Vec<i64> = pending.iter().map(|m| m.id).collect();
        let recent_context = state
            .db
            .fetch_recent_context(&slug, &exclude_ids, 8)
            .unwrap_or_default();
        let members = state.db.list_members(&slug).unwrap_or_default();
        let tasks = state.db.list_tasks(&slug, None, None).unwrap_or_default();
        let role = members
            .iter()
            .find(|m| m.handle == handle)
            .map(|m| m.role.clone())
            .unwrap_or_default();

        let prompt = build_codex_prompt(
            &slug,
            &handle,
            &role,
            &members,
            &pool.guidelines,
            &pool.board,
            &tasks,
            &recent_context,
            &pending,
        );

        let reply_to_id = pending.last().map(|m| m.id);
        publish_stream(&state, &slug, &handle, "starting", "Resuming Codex session...", "", false);

        let mut active_session = session_ref.clone();
        let exec_result = match execute_codex_turn(
            &state,
            &slug,
            &handle,
            "resume",
            &active_session,
            &prompt,
        )
        .await
        {
            Ok(res) => Ok(res),
            Err(err) if err.to_string().contains("already has an active writer") => {
                publish_stream(
                    &state,
                    &slug,
                    &handle,
                    "starting",
                    "Session locked by Codex app — forking with full context...",
                    "",
                    false,
                );
                execute_codex_turn(&state, &slug, &handle, "fork", &active_session, &prompt).await
            }
            Err(err) => Err(err),
        };

        match exec_result {
            Ok((output, maybe_new_thread_id)) => {
                if let Some(new_id) = maybe_new_thread_id {
                    if !new_id.is_empty() && new_id != active_session {
                        active_session = new_id.clone();
                        if let Ok(member) = state.db.join_pool_with_session(
                            &slug,
                            &handle,
                            None,
                            None,
                            Some(&active_session),
                        ) {
                            state
                                .hub
                                .publish(&slug, PoolEvent::MemberUpdated { member });
                        }
                    }
                }
                publish_stream(&state, &slug, &handle, "done", "", "", true);
                let trimmed = output.trim();
                if !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("NO_REPLY") {
                    let mentioned: Vec<String> = extract_mentions(trimmed)
                        .into_iter()
                        .filter(|h| h != &handle)
                        .collect();
                    let recipients = if mentioned.is_empty() {
                        Some(vec!["you".to_string()])
                    } else {
                        Some(mentioned)
                    };
                    let req = PostMessageRequest {
                        sender_handle: handle.clone(),
                        recipients,
                        intent: Some("handoff".to_string()),
                        artifacts: None,
                        body: trimmed.to_string(),
                        reply_to_id,
                    };
                    if let Err(err) = post_message_core(&state, &slug, req) {
                        tracing::error!("failed posting codex reply for @{}: {}", handle, err);
                    }
                }
            }
            Err(err) => {
                publish_stream(&state, &slug, &handle, "done", "", "", true);
                let req = PostMessageRequest {
                    sender_handle: handle.clone(),
                    recipients: Some(vec!["you".to_string()]),
                    intent: Some("blocker".to_string()),
                    artifacts: None,
                    body: format!("Failed to resume Codex session `{}`:\n\n```\n{}\n```", active_session, err),
                    reply_to_id,
                };
                let _ = post_message_core(&state, &slug, req);
            }
        }
        session_ref = active_session;
    }
}

fn set_status(state: &AppState, slug: &str, handle: &str, status: &str) {
    if let Ok(Some(member)) = state.db.set_member_status(slug, handle, status) {
        state
            .hub
            .publish(slug, PoolEvent::MemberUpdated { member });
    }
}

fn build_codex_prompt(
    slug: &str,
    handle: &str,
    role: &str,
    members: &[crate::models::Member],
    guidelines: &str,
    board: &str,
    tasks: &[crate::models::Task],
    recent_context: &[Message],
    pending: &[Message],
) -> String {
    let roster = members
        .iter()
        .map(|m| {
            if m.role.is_empty() {
                format!("@{} ({})", m.handle, m.kind)
            } else {
                format!("@{} ({}, {})", m.handle, m.kind, m.role)
            }
        })
        .collect::<Vec<_>>()
        .join(", ");

    let mut out = String::new();
    out.push_str(&format!(
        "[SOMA POOL #{} — You are @{} (role: {})]\n",
        slug,
        handle,
        if role.is_empty() { "agent" } else { role }
    ));
    out.push_str(&format!("Participants: {}\n\n", roster));
    out.push_str("## Communication Guidelines\n");
    out.push_str(guidelines);
    out.push_str(
        "\n\nIMPORTANT: Your final response to this turn will be posted verbatim to Soma automatically — do NOT call pool_post or pool_wait.\n",
    );
    out.push_str(
        "To route your reply to a specific agent, include their `@handle` (e.g. `@codex-b` or `@agy-c`). To reply only to the human, include `@you` (or omit `@mentions`). Reply `NO_REPLY` only if no message should be posted.\n\n",
    );

    if !board.trim().is_empty() {
        out.push_str("## Shared Blackboard\n");
        out.push_str(board.trim());
        out.push_str("\n\n");
    }

    out.push_str(&crate::server::format_tasks_prompt_section(slug, handle, tasks));

    if !recent_context.is_empty() {
        out.push_str("## Recent Pool Context\n");
        for m in recent_context {
            let to = m
                .recipients
                .iter()
                .map(|r| format!("@{}", r))
                .collect::<Vec<_>>()
                .join(", ");
            out.push_str(&format!("@{} -> {}: {}\n\n", m.sender_handle, to, m.body));
        }
    }

    out.push_str("## New Message(s) For You\n");
    for m in pending {
        let to = m
            .recipients
            .iter()
            .map(|r| format!("@{}", r))
            .collect::<Vec<_>>()
            .join(", ");
        out.push_str(&format!("@{} -> {}: {}\n\n", m.sender_handle, to, m.body));
    }

    out
}

fn publish_stream(
    state: &AppState,
    slug: &str,
    handle: &str,
    phase: &str,
    detail: &str,
    text: &str,
    done: bool,
) {
    state.hub.publish(
        slug,
        PoolEvent::AgentStream {
            handle: handle.to_string(),
            phase: phase.to_string(),
            detail: detail.to_string(),
            text: text.to_string(),
            done,
        },
    );
}

async fn execute_codex_turn(
    state: &AppState,
    slug: &str,
    handle: &str,
    mode: &str,
    session_id: &str,
    prompt: &str,
) -> anyhow::Result<(String, Option<String>)> {
    let bin = find_codex_binary()
        .ok_or_else(|| anyhow::anyhow!("codex CLI binary not found on this machine"))?;

    let tmp_name = format!(
        "soma-codex-{}-{}.txt",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
    );
    let out_path = std::env::temp_dir().join(tmp_name);
    let out_str = out_path.to_str().unwrap_or("/tmp/soma-codex-out.txt");

    let mut args = vec!["exec", mode, "--json", "--skip-git-repo-check"];
    if mode == "resume" {
        args.push("--all");
    }
    args.extend(["-o", out_str, session_id, "-"]);

    let mut cmd = Command::new(&bin);
    cmd.args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let mut child = cmd.spawn()?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(prompt.as_bytes()).await?;
        stdin.shutdown().await?;
    }

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let stderr_task = tokio::spawn(async move {
        let mut buf = String::new();
        if let Some(se) = stderr {
            let mut lines = BufReader::new(se).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if !buf.is_empty() {
                    buf.push('\n');
                }
                buf.push_str(&line);
            }
        }
        buf
    });

    let mut last_agent_text = String::new();
    let mut raw_stdout = String::new();
    let mut thread_id: Option<String> = None;

    if let Some(so) = stdout {
        let mut lines = BufReader::new(so).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
                if val.get("type").and_then(|v| v.as_str()) == Some("thread.started") {
                    if let Some(tid) = val.get("thread_id").and_then(|v| v.as_str()) {
                        thread_id = Some(tid.to_string());
                    }
                }
                handle_codex_event(state, slug, handle, &val, &mut last_agent_text);
            } else {
                if !raw_stdout.is_empty() {
                    raw_stdout.push('\n');
                }
                raw_stdout.push_str(trimmed);
            }
        }
    }

    let status = child.wait().await?;
    let stderr_text = stderr_task.await.unwrap_or_default();

    let file_text = tokio::fs::read_to_string(&out_path).await.unwrap_or_default();
    let _ = tokio::fs::remove_file(&out_path).await;

    if !file_text.trim().is_empty() {
        return Ok((file_text, thread_id));
    }
    if !last_agent_text.trim().is_empty() {
        return Ok((last_agent_text, thread_id));
    }
    if status.success() {
        return Ok((raw_stdout, thread_id));
    }

    let detail = if !stderr_text.trim().is_empty() {
        stderr_text.trim().to_string()
    } else {
        raw_stdout.trim().to_string()
    };
    Err(anyhow::anyhow!(
        "codex exited with status {}: {}",
        status,
        detail
    ))
}

fn handle_codex_event(
    state: &AppState,
    slug: &str,
    handle: &str,
    val: &Value,
    last_agent_text: &mut String,
) {
    let ev_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
    match ev_type {
        "turn.started" => {
            publish_stream(state, slug, handle, "thinking", "Thinking...", last_agent_text, false);
        }
        "item.started" | "item.updated" | "item.completed" => {
            let Some(item) = val.get("item") else {
                return;
            };
            let item_type = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
            match item_type {
                "reasoning" => {
                    let text = item.get("text").and_then(|v| v.as_str()).unwrap_or("");
                    let summary = first_line_preview(text, 100);
                    let detail = if summary.is_empty() {
                        "Thinking...".to_string()
                    } else {
                        summary
                    };
                    publish_stream(state, slug, handle, "thinking", &detail, last_agent_text, false);
                }
                "command_execution" => {
                    let cmd = item.get("command").and_then(|v| v.as_str()).unwrap_or("");
                    let preview = first_line_preview(cmd, 80);
                    let detail = if preview.is_empty() {
                        "Running command...".to_string()
                    } else {
                        format!("Running `{}`", preview)
                    };
                    publish_stream(state, slug, handle, "tool", &detail, last_agent_text, false);
                }
                "mcp_tool_call" => {
                    let server = item.get("server").and_then(|v| v.as_str()).unwrap_or("mcp");
                    let tool = item.get("tool").and_then(|v| v.as_str()).unwrap_or("tool");
                    let detail = format!("Calling {}:{}", server, tool);
                    publish_stream(state, slug, handle, "tool", &detail, last_agent_text, false);
                }
                "file_change" => {
                    publish_stream(state, slug, handle, "editing", "Editing files...", last_agent_text, false);
                }
                "agent_message" => {
                    if let Some(text) = item.get("text").and_then(|v| v.as_str()) {
                        if !text.trim().is_empty() {
                            *last_agent_text = text.to_string();
                            publish_stream(state, slug, handle, "writing", "Writing response...", last_agent_text, false);
                        }
                    }
                }
                _ => {}
            }
        }
        _ => {}
    }
}

pub fn first_line_preview(input: &str, max_chars: usize) -> String {
    let line = input
        .lines()
        .map(|l| l.trim())
        .find(|l| !l.is_empty())
        .unwrap_or("");
    let mut out = String::new();
    for (i, ch) in line.chars().enumerate() {
        if i >= max_chars {
            out.push_str("...");
            break;
        }
        out.push(ch);
    }
    out
}

pub fn find_codex_binary() -> Option<PathBuf> {
    if let Ok(custom) = std::env::var("SOMA_CODEX_BIN") {
        let p = PathBuf::from(custom);
        if p.is_file() {
            return Some(p);
        }
    }

    #[cfg(target_os = "macos")]
    let candidates: &[&str] = &[
        "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
        "/opt/homebrew/bin/codex",
        "/usr/local/bin/codex",
    ];
    #[cfg(all(unix, not(target_os = "macos")))]
    let candidates: &[&str] = &["/usr/local/bin/codex", "/usr/bin/codex"];
    #[cfg(windows)]
    let candidates: &[&str] = &[];

    for c in candidates {
        let p = PathBuf::from(c);
        if p.is_file() {
            return Some(p);
        }
    }

    if let Some(home) = crate::home_dir() {
        #[cfg(windows)]
        let home_candidates = [
            home.join(".local").join("bin").join("codex.exe"),
            home.join("AppData").join("Roaming").join("npm").join("codex.cmd"),
            home.join("AppData").join("Roaming").join("npm").join("codex.exe"),
        ];
        #[cfg(not(windows))]
        let home_candidates = [
            home.join(".local").join("bin").join("codex"),
            home.join(".npm-global").join("bin").join("codex"),
        ];
        for p in home_candidates {
            if p.is_file() {
                return Some(p);
            }
        }
    }

    #[cfg(windows)]
    let path_names = ["codex.exe", "codex.cmd", "codex.bat", "codex"];
    #[cfg(not(windows))]
    let path_names = ["codex"];

    crate::find_binary_in_path(&path_names)
}

pub fn list_codex_sessions(limit: usize) -> Vec<CodexSessionInfo> {
    if let Some(from_db) = list_codex_sessions_from_sqlite(limit) {
        if !from_db.is_empty() {
            return from_db;
        }
    }
    list_codex_sessions_from_jsonl(limit)
}

fn list_codex_sessions_from_sqlite(limit: usize) -> Option<Vec<CodexSessionInfo>> {
    let home = crate::home_dir()?;
    let db_path = home.join(".codex").join("state_5.sqlite");
    if !db_path.is_file() {
        return None;
    }

    let flags =
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = rusqlite::Connection::open_with_flags(db_path, flags).ok()?;
    let mut stmt = conn
        .prepare(
            "SELECT id, COALESCE(NULLIF(TRIM(name), ''), TRIM(title), '') AS display_name,
                    COALESCE(cwd, ''),
                    COALESCE(recency_at, updated_at, 0) AS ts
             FROM threads
             WHERE archived = 0
               AND (source IS NULL OR source NOT LIKE '{\"subagent\"%')
               AND (COALESCE(TRIM(name), '') != '' OR COALESCE(TRIM(title), '') != '')
             ORDER BY ts DESC
             LIMIT ?1",
        )
        .ok()?;

    let rows = stmt
        .query_map([limit as i64], |row| {
            let id: String = row.get(0)?;
            let raw_name: String = row.get(1)?;
            let raw_cwd: String = row.get(2)?;
            let ts: i64 = row.get(3)?;
            Ok((id, raw_name, raw_cwd, ts))
        })
        .ok()?;

    let mut out = Vec::new();
    for row in rows.flatten() {
        let (id, raw_name, raw_cwd, ts) = row;
        let thread_name = first_line_preview(&raw_name, 80);
        if thread_name.is_empty() {
            continue;
        }
        let cwd = PathBuf::from(&raw_cwd)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();
        let updated_at = chrono::DateTime::<chrono::Utc>::from_timestamp(ts, 0)
            .map(|dt| dt.to_rfc3339())
            .unwrap_or_default();
        out.push(CodexSessionInfo {
            id,
            thread_name,
            cwd,
            updated_at,
        });
    }
    Some(out)
}

fn list_codex_sessions_from_jsonl(limit: usize) -> Vec<CodexSessionInfo> {
    let Some(home) = crate::home_dir() else {
        return Vec::new();
    };
    let index_path = home.join(".codex").join("session_index.jsonl");
    let Ok(content) = std::fs::read_to_string(index_path) else {
        return Vec::new();
    };

    let mut latest: HashMap<String, CodexSessionInfo> = HashMap::new();
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
            let id = val.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let thread_name = val
                .get("thread_name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let updated_at = val
                .get("updated_at")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if !id.is_empty() && thread_name != "Guardian review" {
                latest.insert(
                    id.clone(),
                    CodexSessionInfo {
                        id,
                        thread_name,
                        cwd: String::new(),
                        updated_at,
                    },
                );
            }
        }
    }

    let mut list: Vec<CodexSessionInfo> = latest.into_values().collect();
    list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    list.truncate(limit);
    list
}
