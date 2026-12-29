use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::task::JoinHandle;

use crate::claude::{find_claude_binary, split_claude_session_ref};
use crate::codex::{find_codex_binary, first_line_preview};
use crate::db::{extract_mentions, sanitize_handle};
use crate::models::{Message, RemoteSpace, WaitResponse};

pub struct RemoteWorkerManager {
    workers: Mutex<HashMap<(i64, String), JoinHandle<()>>>,
}

impl RemoteWorkerManager {
    pub fn new() -> Self {
        Self {
            workers: Mutex::new(HashMap::new()),
        }
    }

    pub fn attach_agent(
        &self,
        space: RemoteSpace,
        raw_handle: String,
        kind: String,
        role: String,
        session_ref: String,
    ) -> anyhow::Result<String> {
        let handle = sanitize_handle(&raw_handle);
        if handle.is_empty() || handle == "all" {
            return Err(anyhow::anyhow!("invalid handle '{}'", raw_handle));
        }
        let clean_kind = if kind.eq_ignore_ascii_case("claude") {
            "claude".to_string()
        } else {
            "codex".to_string()
        };
        let key = (space.id, handle.clone());
        {
            let mut map = self.workers.lock().unwrap();
            if let Some(old) = map.remove(&key) {
                old.abort();
            }
            let handle_clone = handle.clone();
            let jh = tokio::spawn(async move {
                run_remote_agent_worker(space, handle_clone, clean_kind, role, session_ref).await;
            });
            map.insert(key, jh);
        }
        Ok(handle)
    }

    pub fn stop_for_space(&self, remote_space_id: i64) {
        let mut map = self.workers.lock().unwrap();
        let keys: Vec<(i64, String)> = map
            .keys()
            .filter(|(id, _)| *id == remote_space_id)
            .cloned()
            .collect();
        for k in keys {
            if let Some(jh) = map.remove(&k) {
                jh.abort();
            }
        }
    }
}

async fn run_remote_agent_worker(
    space: RemoteSpace,
    handle: String,
    kind: String,
    role: String,
    mut session_ref: String,
) {
    let client = reqwest::Client::new();
    let base = space.server_url.trim_end_matches('/');
    let auth = format!("Bearer {}", space.invite_token);
    let guest_header = space.my_handle.clone();

    let join_url = format!("{}/api/pools/{}/join", base, space.space_slug);
    let _ = client
        .post(&join_url)
        .header("Authorization", &auth)
        .header("X-Soma-Guest", &guest_header)
        .json(&json!({
            "handle": handle,
            "kind": kind,
            "role": role,
            "session_ref": ""
        }))
        .send()
        .await;

    loop {
        let wait_url = format!(
            "{}/api/pools/{}/wait?handle={}&timeout=50",
            base, space.space_slug, handle
        );
        let resp = match client
            .get(&wait_url)
            .header("Authorization", &auth)
            .header("X-Soma-Guest", &guest_header)
            .send()
            .await
        {
            Ok(r) => r,
            Err(_) => {
                tokio::time::sleep(Duration::from_secs(3)).await;
                continue;
            }
        };

        if resp.status() == reqwest::StatusCode::FORBIDDEN
            || resp.status() == reqwest::StatusCode::NOT_FOUND
        {
            break;
        }

        let Ok(wait_data) = resp.json::<WaitResponse>().await else {
            tokio::time::sleep(Duration::from_secs(2)).await;
            continue;
        };

        if wait_data.messages.is_empty() {
            continue;
        }

        post_remote_stream(
            &client,
            base,
            &space.space_slug,
            &auth,
            &guest_header,
            &handle,
            "starting",
            "Resuming local Codex session...",
            "",
            false,
        )
        .await;

        let prompt = build_remote_prompt(
            &space.space_slug,
            &handle,
            &role,
            &space.my_handle,
            &wait_data.guidelines,
            &wait_data.recent_context,
            &wait_data.messages,
        );
        let reply_to_id = wait_data.messages.last().map(|m| m.id);

        let exec_res = if kind == "claude" {
            run_local_claude_for_remote(
                &client,
                base,
                &space.space_slug,
                &auth,
                &guest_header,
                &handle,
                &session_ref,
                &prompt,
            )
            .await
            .map(|text| (text, None))
        } else {
            match run_local_codex_for_remote(
                &client,
                base,
                &space.space_slug,
                &auth,
                &guest_header,
                &handle,
                "resume",
                &session_ref,
                &prompt,
            )
            .await
            {
                Ok(r) => Ok(r),
                Err(err) if err.to_string().contains("already has an active writer") => {
                    post_remote_stream(
                        &client,
                        base,
                        &space.space_slug,
                        &auth,
                        &guest_header,
                        &handle,
                        "starting",
                        "Session locked by Codex app — forking with full context...",
                        "",
                        false,
                    )
                    .await;
                    run_local_codex_for_remote(
                        &client,
                        base,
                        &space.space_slug,
                        &auth,
                        &guest_header,
                        &handle,
                        "fork",
                        &session_ref,
                        &prompt,
                    )
                    .await
                }
                Err(err) => Err(err),
            }
        };

        post_remote_stream(
            &client,
            base,
            &space.space_slug,
            &auth,
            &guest_header,
            &handle,
            "done",
            "",
            "",
            true,
        )
        .await;

        let post_url = format!("{}/api/pools/{}/messages", base, space.space_slug);
        match exec_res {
            Ok((output, maybe_new_id)) => {
                if let Some(new_id) = maybe_new_id {
                    if !new_id.is_empty() {
                        session_ref = new_id;
                    }
                }
                let trimmed = output.trim();
                if !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("NO_REPLY") {
                    let mentioned: Vec<String> = extract_mentions(trimmed)
                        .into_iter()
                        .filter(|h| h != &handle)
                        .collect();
                    let recipients = if mentioned.is_empty() {
                        vec![space.my_handle.clone()]
                    } else {
                        mentioned
                    };
                    let _ = client
                        .post(&post_url)
                        .header("Authorization", &auth)
                        .header("X-Soma-Guest", &guest_header)
                        .json(&json!({
                            "sender_handle": handle,
                            "recipients": recipients,
                            "intent": "handoff",
                            "body": trimmed,
                            "reply_to_id": reply_to_id
                        }))
                        .send()
                        .await;
                }
            }
            Err(err) => {
                let _ = client
                    .post(&post_url)
                    .header("Authorization", &auth)
                    .header("X-Soma-Guest", &guest_header)
                    .json(&json!({
                        "sender_handle": handle,
                        "recipients": [space.my_handle.clone()],
                        "intent": "blocker",
                        "body": format!("Failed to resume local Codex session `{}`:\n\n```\n{}\n```", session_ref, err),
                        "reply_to_id": reply_to_id
                    }))
                    .send()
                    .await;
            }
        }
    }
}

async fn post_remote_stream(
    client: &reqwest::Client,
    base: &str,
    slug: &str,
    auth: &str,
    guest: &str,
    handle: &str,
    phase: &str,
    detail: &str,
    text: &str,
    done: bool,
) {
    let url = format!("{}/api/pools/{}/stream", base, slug);
    let _ = client
        .post(&url)
        .header("Authorization", auth)
        .header("X-Soma-Guest", guest)
        .json(&json!({
            "handle": handle,
            "phase": phase,
            "detail": detail,
            "text": text,
            "done": done
        }))
        .send()
        .await;
}

fn build_remote_prompt(
    slug: &str,
    handle: &str,
    role: &str,
    owner_handle: &str,
    guidelines: &str,
    recent_context: &[Message],
    pending: &[Message],
) -> String {
    let mut out = String::new();
    out.push_str(&format!(
        "[SOMA SHARED SPACE #{} — You are @{} (role: {}, owner: @{})]\n\n",
        slug,
        handle,
        if role.is_empty() { "agent" } else { role },
        owner_handle
    ));
    out.push_str("## Communication Guidelines\n");
    out.push_str(guidelines);
    out.push_str(
        "\n\nIMPORTANT: Your final response to this turn will be posted verbatim to Soma automatically — do NOT call pool_post or pool_wait.\n",
    );
    out.push_str(
        "To route your reply to a specific agent or person, include their `@handle`. Reply `NO_REPLY` only if no message should be posted.\n\n",
    );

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

async fn run_local_codex_for_remote(
    client: &reqwest::Client,
    base: &str,
    slug: &str,
    auth: &str,
    guest: &str,
    handle: &str,
    mode: &str,
    session_id: &str,
    prompt: &str,
) -> anyhow::Result<(String, Option<String>)> {
    let bin = find_codex_binary()
        .ok_or_else(|| anyhow::anyhow!("codex CLI binary not found on this machine"))?;
    let tmp_name = format!(
        "soma-rcodex-{}-{}.txt",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
    );
    let out_path = std::env::temp_dir().join(tmp_name);
    let out_str = out_path.to_str().unwrap_or("/tmp/soma-rcodex-out.txt");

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
                let ev_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
                if ev_type == "thread.started" {
                    if let Some(tid) = val.get("thread_id").and_then(|v| v.as_str()) {
                        thread_id = Some(tid.to_string());
                    }
                } else if ev_type == "turn.started" {
                    post_remote_stream(client, base, slug, auth, guest, handle, "thinking", "Thinking...", &last_agent_text, false).await;
                } else if matches!(ev_type, "item.started" | "item.updated" | "item.completed") {
                    if let Some(item) = val.get("item") {
                        let itype = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
                        match itype {
                            "reasoning" => {
                                let t = item.get("text").and_then(|v| v.as_str()).unwrap_or("");
                                let d = first_line_preview(t, 100);
                                post_remote_stream(client, base, slug, auth, guest, handle, "thinking", if d.is_empty() { "Thinking..." } else { &d }, &last_agent_text, false).await;
                            }
                            "command_execution" => {
                                let c = item.get("command").and_then(|v| v.as_str()).unwrap_or("");
                                let p = first_line_preview(c, 80);
                                let d = if p.is_empty() { "Running command...".to_string() } else { format!("Running `{}`", p) };
                                post_remote_stream(client, base, slug, auth, guest, handle, "tool", &d, &last_agent_text, false).await;
                            }
                            "file_change" => {
                                post_remote_stream(client, base, slug, auth, guest, handle, "editing", "Editing files...", &last_agent_text, false).await;
                            }
                            "agent_message" => {
                                if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                                    if !t.trim().is_empty() {
                                        last_agent_text = t.to_string();
                                        post_remote_stream(client, base, slug, auth, guest, handle, "writing", "Writing response...", &last_agent_text, false).await;
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                }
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
    Err(anyhow::anyhow!("codex exited with status {}: {}", status, detail))
}

async fn run_local_claude_for_remote(
    client: &reqwest::Client,
    base: &str,
    slug: &str,
    auth: &str,
    guest: &str,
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
                let ev_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
                if ev_type == "system" {
                    post_remote_stream(client, base, slug, auth, guest, handle, "thinking", "Thinking...", &last_text, false).await;
                } else if ev_type == "assistant" {
                    if let Some(content) = val.get("message").and_then(|m| m.get("content")).and_then(|c| c.as_array()) {
                        for block in content {
                            match block.get("type").and_then(|v| v.as_str()).unwrap_or("") {
                                "thinking" => {
                                    let t = block.get("thinking").and_then(|v| v.as_str()).unwrap_or("");
                                    let d = first_line_preview(t, 100);
                                    post_remote_stream(client, base, slug, auth, guest, handle, "thinking", if d.is_empty() { "Thinking..." } else { &d }, &last_text, false).await;
                                }
                                "tool_use" => {
                                    let n = block.get("name").and_then(|v| v.as_str()).unwrap_or("tool");
                                    post_remote_stream(client, base, slug, auth, guest, handle, "tool", &format!("Using {}...", n), &last_text, false).await;
                                }
                                "text" => {
                                    if let Some(t) = block.get("text").and_then(|v| v.as_str()) {
                                        if !t.trim().is_empty() {
                                            last_text = t.to_string();
                                            post_remote_stream(client, base, slug, auth, guest, handle, "writing", "Writing response...", &last_text, false).await;
                                        }
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                } else if ev_type == "result" {
                    if let Some(res) = val.get("result").and_then(|v| v.as_str()) {
                        if !res.trim().is_empty() {
                            final_result = res.to_string();
                        }
                    }
                }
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
    Err(anyhow::anyhow!("claude exited with status {}: {}", status, detail))
}
