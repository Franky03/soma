use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Mutex;

use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

use crate::codex::first_line_preview;
use crate::db::extract_mentions;
use crate::models::{ClaudeSessionInfo, Message, PoolEvent, PostMessageRequest};
use crate::server::{AppState, post_message_core};

pub struct ClaudeRunner {
    active_workers: Mutex<HashSet<(String, String)>>,
}

impl ClaudeRunner {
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
            if member.kind != "claude" || member.session_ref.trim().is_empty() {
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
                run_claude_loop(
                    worker_state.clone(),
                    worker_slug.clone(),
                    worker_handle.clone(),
                    session_ref,
                )
                .await;
                let mut active = worker_state.claude.active_workers.lock().unwrap();
                active.remove(&(worker_slug, worker_handle));
            });
        }
    }
}

pub fn split_claude_session_ref(session_ref: &str) -> (&str, Option<&str>) {
    if let Some((id, cwd)) = session_ref.split_once("::") {
        let clean_cwd = cwd.trim();
        if clean_cwd.is_empty() {
            (id.trim(), None)
        } else {
            (id.trim(), Some(clean_cwd))
        }
    } else {
        (session_ref.trim(), None)
    }
}

async fn run_claude_loop(state: AppState, slug: String, handle: String, session_ref: String) {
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
                tracing::error!("claude runner failed reading unread for @{}: {}", handle, err);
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

        let prompt = build_claude_prompt(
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
        publish_stream(
            &state,
            &slug,
            &handle,
            "starting",
            "Resuming Claude Code session...",
            "",
            false,
        );

        match execute_claude_turn(&state, &slug, &handle, &session_ref, &prompt).await {
            Ok(output) => {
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
                        tracing::error!("failed posting claude reply for @{}: {}", handle, err);
                    }
                }
            }
            Err(err) => {
                publish_stream(&state, &slug, &handle, "done", "", "", true);
                let (sid, _) = split_claude_session_ref(&session_ref);
                let req = PostMessageRequest {
                    sender_handle: handle.clone(),
                    recipients: Some(vec!["you".to_string()]),
                    intent: Some("blocker".to_string()),
                    artifacts: None,
                    body: format!(
                        "Failed to resume Claude Code session `{}`:\n\n```\n{}\n```",
                        sid, err
                    ),
                    reply_to_id,
                };
                let _ = post_message_core(&state, &slug, req);
            }
        }
    }
}

fn set_status(state: &AppState, slug: &str, handle: &str, status: &str) {
    if let Ok(Some(member)) = state.db.set_member_status(slug, handle, status) {
        state
            .hub
            .publish(slug, PoolEvent::MemberUpdated { member });
    }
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

fn build_claude_prompt(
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
        "[SOMA SPACE #{} — You are @{} (role: {})]\n",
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
        "To route your reply to a specific agent, include their `@handle`. To reply only to the human, include `@you` (or omit `@mentions`). Reply `NO_REPLY` only if no message should be posted.\n\n",
    );

    if !board.trim().is_empty() {
        out.push_str("## Shared Blackboard\n");
        out.push_str(board.trim());
        out.push_str("\n\n");
    }

    out.push_str(&crate::server::format_tasks_prompt_section(slug, handle, tasks));

    if !recent_context.is_empty() {
        out.push_str("## Recent Space Context\n");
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

async fn execute_claude_turn(
    state: &AppState,
    slug: &str,
    handle: &str,
    session_ref: &str,
    prompt: &str,
) -> anyhow::Result<String> {
    let bin = find_claude_binary()
        .ok_or_else(|| anyhow::anyhow!("claude CLI binary not found on this machine"))?;

    let (session_id, project_cwd) = split_claude_session_ref(session_ref);
    let mut cmd = Command::new(&bin);
    cmd.args([
        "-p",
        "--resume",
        session_id,
        "--output-format",
        "stream-json",
        "--verbose",
        "--permission-mode",
        "acceptEdits",
    ])
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());

    if let Some(dir) = project_cwd {
        if PathBuf::from(dir).is_dir() {
            cmd.current_dir(dir);
        }
    }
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

    let mut last_text = String::new();
    let mut final_result = String::new();
    let mut raw_stdout = String::new();

    if let Some(so) = stdout {
        let mut lines = BufReader::new(so).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
                handle_claude_event(state, slug, handle, &val, &mut last_text, &mut final_result);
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

    if !final_result.trim().is_empty() {
        return Ok(final_result);
    }
    if !last_text.trim().is_empty() {
        return Ok(last_text);
    }
    if status.success() {
        return Ok(raw_stdout);
    }

    let detail = if !stderr_text.trim().is_empty() {
        stderr_text.trim().to_string()
    } else {
        raw_stdout.trim().to_string()
    };
    Err(anyhow::anyhow!(
        "claude exited with status {}: {}",
        status,
        detail
    ))
}

fn handle_claude_event(
    state: &AppState,
    slug: &str,
    handle: &str,
    val: &Value,
    last_text: &mut String,
    final_result: &mut String,
) {
    let ev_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
    match ev_type {
        "system" => {
            publish_stream(state, slug, handle, "thinking", "Thinking...", last_text, false);
        }
        "assistant" => {
            if let Some(content) = val
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(|c| c.as_array())
            {
                for block in content {
                    let btype = block.get("type").and_then(|v| v.as_str()).unwrap_or("");
                    match btype {
                        "thinking" => {
                            let t = block.get("thinking").and_then(|v| v.as_str()).unwrap_or("");
                            let d = first_line_preview(t, 100);
                            publish_stream(
                                state,
                                slug,
                                handle,
                                "thinking",
                                if d.is_empty() { "Thinking..." } else { &d },
                                last_text,
                                false,
                            );
                        }
                        "tool_use" => {
                            let name = block.get("name").and_then(|v| v.as_str()).unwrap_or("tool");
                            let detail = format!("Using {}...", name);
                            publish_stream(state, slug, handle, "tool", &detail, last_text, false);
                        }
                        "text" => {
                            if let Some(t) = block.get("text").and_then(|v| v.as_str()) {
                                if !t.trim().is_empty() {
                                    *last_text = t.to_string();
                                    publish_stream(
                                        state,
                                        slug,
                                        handle,
                                        "writing",
                                        "Writing response...",
                                        last_text,
                                        false,
                                    );
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
        "result" => {
            if let Some(res) = val.get("result").and_then(|v| v.as_str()) {
                if !res.trim().is_empty() {
                    *final_result = res.to_string();
                }
            }
        }
        _ => {}
    }
}

pub fn find_claude_binary() -> Option<PathBuf> {
    if let Ok(custom) = std::env::var("SOMA_CLAUDE_BIN") {
        let p = PathBuf::from(custom);
        if p.is_file() {
            return Some(p);
        }
    }

    if let Some(home) = crate::home_dir() {
        #[cfg(windows)]
        let home_candidates = [
            home.join(".local").join("bin").join("claude.exe"),
            home.join("AppData").join("Roaming").join("npm").join("claude.cmd"),
            home.join("AppData").join("Roaming").join("npm").join("claude.exe"),
        ];
        #[cfg(not(windows))]
        let home_candidates = [
            home.join(".local").join("bin").join("claude"),
            home.join(".npm-global").join("bin").join("claude"),
        ];
        for p in home_candidates {
            if p.is_file() {
                return Some(p);
            }
        }
    }

    #[cfg(not(windows))]
    {
        for c in ["/opt/homebrew/bin/claude", "/usr/local/bin/claude"] {
            let p = PathBuf::from(c);
            if p.is_file() {
                return Some(p);
            }
        }
    }

    #[cfg(windows)]
    let path_names = ["claude.exe", "claude.cmd", "claude.bat", "claude"];
    #[cfg(not(windows))]
    let path_names = ["claude"];

    crate::find_binary_in_path(&path_names)
}

pub fn list_claude_sessions(limit: usize) -> Vec<ClaudeSessionInfo> {
    let Some(home) = crate::home_dir() else {
        return Vec::new();
    };
    let hist_path = home.join(".claude").join("history.jsonl");
    let Ok(content) = std::fs::read_to_string(hist_path) else {
        return Vec::new();
    };

    struct Agg {
        id: String,
        title: String,
        project_path: String,
        ts_ms: i64,
    }

    let mut by_id: HashMap<String, Agg> = HashMap::new();
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let sid = val
            .get("sessionId")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if sid.is_empty() {
            continue;
        }
        let display = val
            .get("display")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let project = val
            .get("project")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let ts_ms = val.get("timestamp").and_then(|v| v.as_i64()).unwrap_or(0);

        let usable_title = if !display.is_empty() && !display.starts_with('/') {
            first_line_preview(display, 80)
        } else {
            String::new()
        };

        let entry = by_id.entry(sid.clone()).or_insert_with(|| Agg {
            id: sid,
            title: String::new(),
            project_path: project.clone(),
            ts_ms,
        });
        if ts_ms >= entry.ts_ms {
            entry.ts_ms = ts_ms;
            if !project.is_empty() {
                entry.project_path = project;
            }
        }
        if !usable_title.is_empty() {
            entry.title = usable_title;
        }
    }

    let mut list: Vec<Agg> = by_id
        .into_values()
        .filter(|a| !a.title.is_empty())
        .collect();
    list.sort_by(|a, b| b.ts_ms.cmp(&a.ts_ms));
    list.truncate(limit);

    list.into_iter()
        .map(|a| {
            let cwd = PathBuf::from(&a.project_path)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            let updated_at = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(a.ts_ms)
                .map(|dt| dt.to_rfc3339())
                .unwrap_or_default();
            ClaudeSessionInfo {
                id: a.id,
                thread_name: a.title,
                cwd,
                project_path: a.project_path,
                updated_at,
            }
        })
        .collect()
}
