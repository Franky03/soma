use axum::{Json, extract::State, http::StatusCode, response::IntoResponse};
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

use crate::models::{CreateTaskRequest, PostMessageRequest, UpdateTaskRequest, WaitResponse};
use crate::server::{
    AppState, create_task_core, post_message_core, update_task_core, wait_for_messages,
};

const PROTOCOL_VERSION: &str = "2024-11-05";

pub async fn mcp_http_handler(
    State(state): State<AppState>,
    Json(req): Json<Value>,
) -> impl IntoResponse {
    match handle_mcp_request_in_process(&state, req).await {
        Some(resp) => (StatusCode::OK, Json(resp)).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    }
}

pub async fn run_stdio_bridge(server_url: &str) -> anyhow::Result<()> {
    let client = reqwest::Client::new();
    let base = server_url.trim_end_matches('/');
    let endpoint = format!("{}/mcp", base);

    let stdin = tokio::io::stdin();
    let mut stdout = tokio::io::stdout();
    let mut lines = BufReader::new(stdin).lines();

    while let Some(line) = lines.next_line().await? {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(e) => {
                let err_resp = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32700, "message": format!("parse error: {}", e) }
                });
                write_json_line(&mut stdout, &err_resp).await?;
                continue;
            }
        };

        let id = req.get("id").cloned();
        let resp = match client.post(&endpoint).json(&req).send().await {
            Ok(http_resp) => {
                if http_resp.status() == reqwest::StatusCode::ACCEPTED {
                    continue;
                }
                match http_resp.json::<Value>().await {
                    Ok(v) => v,
                    Err(e) => rpc_error(
                        id.unwrap_or(Value::Null),
                        -32603,
                        format!("invalid response from soma daemon: {}", e),
                    ),
                }
            }
            Err(e) => {
                if id.is_none() {
                    continue;
                }
                rpc_error(
                    id.unwrap_or(Value::Null),
                    -32603,
                    format!(
                        "cannot reach soma daemon at {} (run `soma serve` first): {}",
                        base, e
                    ),
                )
            }
        };

        write_json_line(&mut stdout, &resp).await?;
    }
    Ok(())
}

async fn write_json_line(stdout: &mut tokio::io::Stdout, val: &Value) -> anyhow::Result<()> {
    let mut s = serde_json::to_string(val)?;
    s.push('\n');
    stdout.write_all(s.as_bytes()).await?;
    stdout.flush().await?;
    Ok(())
}

async fn handle_mcp_request_in_process(state: &AppState, req: Value) -> Option<Value> {
    let method = req.get("method").and_then(|m| m.as_str()).unwrap_or("");
    let id = req.get("id").cloned();
    let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

    if method.starts_with("notifications/") || id.is_none() {
        return None;
    }
    let id = id.unwrap();

    let result = match method {
        "initialize" => Ok(json!({
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": { "tools": {} },
            "serverInfo": {
                "name": "soma",
                "version": env!("CARGO_PKG_VERSION")
            }
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tool_definitions() })),
        "tools/call" => handle_tool_call(state, params).await,
        other => Err((-32601, format!("method not found: {}", other))),
    };

    match result {
        Ok(res) => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": res
        })),
        Err((code, msg)) => Some(rpc_error(id, code, msg)),
    }
}

fn opt_str(args: &Value, key: &str) -> Option<String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .filter(|s| !s.trim().is_empty())
}

async fn handle_tool_call(state: &AppState, params: Value) -> Result<Value, (i64, String)> {
    let name = params
        .get("name")
        .and_then(|v| v.as_str())
        .ok_or((-32602, "missing tool name".to_string()))?;
    let args = params
        .get("arguments")
        .cloned()
        .unwrap_or_else(|| json!({}));

    match name {
        "pool_join" => {
            let pool = req_str(&args, "pool")?;
            let handle = req_str(&args, "handle")?;
            let kind = args.get("kind").and_then(|v| v.as_str());
            let role = args.get("role").and_then(|v| v.as_str());
            match state.db.join_pool(&pool, &handle, kind, role) {
                Ok(member) => {
                    state.hub.publish(
                        &pool,
                        crate::models::PoolEvent::MemberUpdated {
                            member: member.clone(),
                        },
                    );
                    let members = state.db.list_members(&pool).unwrap_or_default();
                    let pool_info = state.db.get_pool(&pool).ok().flatten();
                    let guidelines = pool_info
                        .as_ref()
                        .map(|p| p.guidelines.clone())
                        .unwrap_or_default();
                    let board = pool_info.map(|p| p.board).unwrap_or_default();
                    Ok(tool_ok(json!({
                        "member": member,
                        "members": members,
                        "guidelines": guidelines,
                        "board": board
                    })))
                }
                Err(e) => Ok(tool_err(e.to_string())),
            }
        }
        "pool_post" => {
            let pool = req_str(&args, "pool")?;
            let handle = req_str(&args, "handle")?;
            let body = req_str(&args, "body")?;
            let recipients = args.get("to").and_then(|v| {
                if let Some(arr) = v.as_array() {
                    Some(
                        arr.iter()
                            .filter_map(|x| x.as_str().map(|s| s.to_string()))
                            .collect::<Vec<_>>(),
                    )
                } else {
                    v.as_str().map(|s| vec![s.to_string()])
                }
            });
            let reply_to_id = args.get("reply_to_id").and_then(|v| v.as_i64());
            let intent = args
                .get("intent")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let artifacts = args.get("artifacts").and_then(|v| {
                v.as_array().map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect::<Vec<_>>()
                })
            });

            let req = PostMessageRequest {
                sender_handle: handle,
                recipients,
                intent,
                artifacts,
                body,
                reply_to_id,
            };
            match post_message_core(state, &pool, req) {
                Ok((message, pool_state, hit_hop_limit)) => Ok(tool_ok(json!({
                    "message": message,
                    "hop_count": pool_state.current_hops,
                    "max_auto_hops": pool_state.max_auto_hops,
                    "hop_limit_reached": hit_hop_limit
                }))),
                Err(e) => Ok(tool_err(e.to_string())),
            }
        }
        "pool_read" => {
            let pool = req_str(&args, "pool")?;
            let handle = args.get("handle").and_then(|v| v.as_str());
            let after_id = args.get("since_id").and_then(|v| v.as_i64()).unwrap_or(0);
            let limit = args.get("limit").and_then(|v| v.as_i64()).unwrap_or(50);

            if let Some(h) = handle {
                if args.get("since_id").is_none() {
                    match state.db.fetch_unread_for_member(&pool, h, true) {
                        Ok(messages) => return Ok(tool_ok(json!({ "messages": messages }))),
                        Err(e) => return Ok(tool_err(e.to_string())),
                    }
                }
            }
            match state.db.list_messages(&pool, after_id, limit, None) {
                Ok(messages) => Ok(tool_ok(json!({ "messages": messages }))),
                Err(e) => Ok(tool_err(e.to_string())),
            }
        }
        "pool_wait" => {
            let pool = req_str(&args, "pool")?;
            let handle = req_str(&args, "handle")?;
            let timeout = args
                .get("timeout_secs")
                .and_then(|v| v.as_u64())
                .unwrap_or(50)
                .min(600);
            match wait_for_messages(state, &pool, &handle, timeout).await {
                Ok(resp) => Ok(tool_ok(serde_json::to_value::<WaitResponse>(resp).unwrap())),
                Err(e) => Ok(tool_err(e.to_string())),
            }
        }
        "pool_post_and_wait" => {
            let pool = req_str(&args, "pool")?;
            let handle = req_str(&args, "handle")?;
            let body = req_str(&args, "body")?;
            let recipients = args.get("to").and_then(|v| {
                if let Some(arr) = v.as_array() {
                    Some(
                        arr.iter()
                            .filter_map(|x| x.as_str().map(|s| s.to_string()))
                            .collect::<Vec<_>>(),
                    )
                } else {
                    v.as_str().map(|s| vec![s.to_string()])
                }
            });
            let reply_to_id = args.get("reply_to_id").and_then(|v| v.as_i64());
            let intent = args
                .get("intent")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let artifacts = args.get("artifacts").and_then(|v| {
                v.as_array().map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect::<Vec<_>>()
                })
            });
            let timeout = args
                .get("timeout_secs")
                .and_then(|v| v.as_u64())
                .unwrap_or(50)
                .min(600);

            let req = PostMessageRequest {
                sender_handle: handle.clone(),
                recipients,
                intent,
                artifacts,
                body,
                reply_to_id,
            };
            let (posted, pool_state, hit_hop_limit) = match post_message_core(state, &pool, req) {
                Ok(res) => res,
                Err(e) => return Ok(tool_err(e.to_string())),
            };

            if hit_hop_limit {
                return Ok(tool_ok(json!({
                    "posted": posted,
                    "hop_count": pool_state.current_hops,
                    "max_auto_hops": pool_state.max_auto_hops,
                    "hop_limit_reached": true,
                    "wait": {
                        "timeout": false,
                        "paused": true,
                        "hop_limit_reached": true,
                        "guidelines": pool_state.guidelines,
                        "recent_context": [],
                        "messages": []
                    }
                })));
            }

            match wait_for_messages(state, &pool, &handle, timeout).await {
                Ok(wait_resp) => Ok(tool_ok(json!({
                    "posted": posted,
                    "hop_count": pool_state.current_hops,
                    "max_auto_hops": pool_state.max_auto_hops,
                    "hop_limit_reached": false,
                    "wait": wait_resp
                }))),
                Err(e) => Ok(tool_err(e.to_string())),
            }
        }
        "pool_members" => {
            let pool = req_str(&args, "pool")?;
            match state.db.list_members(&pool) {
                Ok(members) => Ok(tool_ok(json!({ "members": members }))),
                Err(e) => Ok(tool_err(e.to_string())),
            }
        }
        "pool_board_read" => {
            let pool = req_str(&args, "pool")?;
            match state.db.get_pool(&pool) {
                Ok(Some(p)) => Ok(tool_ok(json!({
                    "pool": p.slug,
                    "board": p.board,
                    "guidelines": p.guidelines
                }))),
                Ok(None) => Ok(tool_err(format!("pool '{}' not found", pool))),
                Err(e) => Ok(tool_err(e.to_string())),
            }
        }
        "pool_board_update" => {
            let pool = req_str(&args, "pool")?;
            let content = req_str(&args, "content")?;
            match state
                .db
                .update_pool(&pool, None, None, None, None, None, None, Some(content))
            {
                Ok(updated) => {
                    state.hub.publish(
                        &updated.slug,
                        crate::models::PoolEvent::PoolUpdated {
                            pool: updated.clone(),
                        },
                    );
                    Ok(tool_ok(json!({
                        "pool": updated.slug,
                        "board": updated.board
                    })))
                }
                Err(e) => Ok(tool_err(e.to_string())),
            }
        }
        "task_list" => {
            let pool = req_str(&args, "pool")?;
            let assignee = opt_str(&args, "assignee");
            let status = opt_str(&args, "status");
            match state
                .db
                .list_tasks(&pool, assignee.as_deref(), status.as_deref())
            {
                Ok(tasks) => Ok(tool_ok(json!({ "tasks": tasks }))),
                Err(e) => Ok(tool_err(e.to_string())),
            }
        }
        "task_create" => {
            let pool = req_str(&args, "pool")?;
            let title = req_str(&args, "title")?;
            let assignee_handle = req_str(&args, "assignee")?;
            let creator_handle = req_str(&args, "creator")?;
            let description = opt_str(&args, "description");
            let priority = opt_str(&args, "priority");
            let status = opt_str(&args, "status");
            let blocked_reason = opt_str(&args, "blocked_reason");
            let blocked_by = args.get("blocked_by").and_then(|v| v.as_array()).map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                    .collect()
            });
            let req = CreateTaskRequest {
                title,
                description,
                assignee_handle,
                creator_handle,
                status,
                priority,
                blocked_reason,
                blocked_by,
            };
            match create_task_core(state, &pool, req) {
                Ok(task) => Ok(tool_ok(json!({ "task": task }))),
                Err(e) => Ok(tool_err(e.to_string())),
            }
        }
        "task_update" => {
            let pool = req_str(&args, "pool")?;
            let code = req_str(&args, "code")?;
            let actor_handle = opt_str(&args, "actor");
            let title = opt_str(&args, "title");
            let description = opt_str(&args, "description");
            let status = opt_str(&args, "status");
            let priority = opt_str(&args, "priority");
            let assignee_handle = opt_str(&args, "assignee");
            let blocked_reason = opt_str(&args, "blocked_reason");
            let blocked_by = args.get("blocked_by").and_then(|v| v.as_array()).map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                    .collect()
            });
            let req = UpdateTaskRequest {
                actor_handle,
                title,
                description,
                status,
                priority,
                assignee_handle,
                blocked_reason,
                blocked_by,
            };
            match update_task_core(state, &pool, &code, req) {
                Ok((task, unblocked)) => {
                    Ok(tool_ok(json!({ "task": task, "unblocked": unblocked })))
                }
                Err(e) => Ok(tool_err(e.to_string())),
            }
        }
        unknown => Err((-32602, format!("unknown tool '{}'", unknown))),
    }
}

fn req_str(args: &Value, key: &str) -> Result<String, (i64, String)> {
    args.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| (-32602, format!("missing required string argument '{}'", key)))
}

fn tool_ok(payload: Value) -> Value {
    let text = serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".to_string());
    json!({
        "content": [{ "type": "text", "text": text }],
        "isError": false
    })
}

fn tool_err(msg: String) -> Value {
    json!({
        "content": [{ "type": "text", "text": msg }],
        "isError": true
    })
}

fn rpc_error(id: Value, code: i64, msg: String) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": code, "message": msg }
    })
}

fn tool_definitions() -> Value {
    json!([
        {
            "name": "pool_join",
            "description": "Register this agent conversation in a Soma pool with a handle and optional role.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "pool": { "type": "string", "description": "Pool slug (e.g. 'general' or 'sprint-1')" },
                    "handle": { "type": "string", "description": "Unique handle without @ (e.g. 'codex-a', 'agy-c')" },
                    "kind": { "type": "string", "description": "Agent runtime kind: codex, antigravity, claude, other" },
                    "role": { "type": "string", "description": "Short role description (e.g. 'backend', 'frontend', 'reviewer')" }
                },
                "required": ["pool", "handle"]
            }
        },
        {
            "name": "pool_post",
            "description": "Post your COMPLETE, full Markdown response to Soma (replaces copy-pasting between chats). Put the exact detailed explanation, results, code/test output, changed files, and conclusions you would give the user in your chat — NEVER leave the real output in your local chat and send a short ping. Directly address the previous agent's points.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "pool": { "type": "string", "description": "Pool slug" },
                    "handle": { "type": "string", "description": "Your own handle" },
                    "to": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "Target handles (e.g. ['codex-b'] or ['all']). Optional if @mentions are in body."
                    },
                    "intent": {
                        "type": "string",
                        "enum": ["handoff", "proposal", "review", "question", "decision", "blocker", "update"],
                        "description": "Typed message intent"
                    },
                    "artifacts": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "File paths, commit SHAs, or artifact pointers referenced by this message"
                    },
                    "body": { "type": "string", "description": "Markdown message body" },
                    "reply_to_id": { "type": "integer", "description": "Optional message id being replied to" }
                },
                "required": ["pool", "handle", "body"]
            }
        },
        {
            "name": "pool_read",
            "description": "Read unread messages for your handle (or recent pool messages when since_id is provided).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "pool": { "type": "string" },
                    "handle": { "type": "string" },
                    "since_id": { "type": "integer" },
                    "limit": { "type": "integer" }
                },
                "required": ["pool"]
            }
        },
        {
            "name": "pool_wait",
            "description": "Block until a new message arrives for your handle or @all. Marks your status as listening while waiting.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "pool": { "type": "string" },
                    "handle": { "type": "string" },
                    "timeout_secs": { "type": "integer", "description": "Max seconds to wait (default 50 to stay under 60s MCP client timeouts, max 600)" }
                },
                "required": ["pool", "handle"]
            }
        },
        {
            "name": "pool_post_and_wait",
            "description": "Post your COMPLETE, full Markdown response to Soma (exact detailed explanation, results, code/test output, changed files, and conclusions — NEVER summarize or send a short ping) directly addressing the previous agent's points, and immediately block waiting for the next incoming message (with recent_context) in a single tool call.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "pool": { "type": "string", "description": "Pool slug" },
                    "handle": { "type": "string", "description": "Your own handle" },
                    "to": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "Target handles (e.g. ['codex-b'] or ['you']). Always specify targets to avoid waking everyone."
                    },
                    "intent": {
                        "type": "string",
                        "enum": ["handoff", "proposal", "review", "question", "decision", "blocker", "update"],
                        "description": "Typed message intent"
                    },
                    "artifacts": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "File paths, commit SHAs, or artifact pointers referenced by this message"
                    },
                    "body": { "type": "string", "description": "Markdown message body" },
                    "reply_to_id": { "type": "integer", "description": "Optional message id being replied to" },
                    "timeout_secs": { "type": "integer", "description": "Max seconds to wait after posting (default 50, max 600)" }
                },
                "required": ["pool", "handle", "body"]
            }
        },
        {
            "name": "pool_members",
            "description": "List all members currently registered in a pool along with their role and live status.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "pool": { "type": "string" }
                },
                "required": ["pool"]
            }
        },
        {
            "name": "pool_board_read",
            "description": "Read the pool's shared Blackboard (Goal, Decisions, Contracts, Open Tasks) and communication guidelines.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "pool": { "type": "string" }
                },
                "required": ["pool"]
            }
        },
        {
            "name": "pool_board_update",
            "description": "Update the pool's shared Blackboard Markdown document with new decisions, contracts, or task progress.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "pool": { "type": "string" },
                    "content": { "type": "string", "description": "Full updated Markdown content of the shared Blackboard" }
                },
                "required": ["pool", "content"]
            }
        },
        {
            "name": "task_list",
            "description": "List tasks in a Space, optionally filtered by assignee handle or status (todo, in_progress, blocked, done).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "pool": { "type": "string" },
                    "assignee": { "type": "string" },
                    "status": { "type": "string", "enum": ["todo", "in_progress", "blocked", "done"] }
                },
                "required": ["pool"]
            }
        },
        {
            "name": "task_create",
            "description": "Create a new task assigned to a responsible agent (or 'you' for the human) in a Space. Supports blocked_by dependencies (e.g. ['T-1']) which automatically block the task until those dependencies are done.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "pool": { "type": "string" },
                    "creator": { "type": "string", "description": "Your own handle" },
                    "assignee": { "type": "string", "description": "Responsible agent handle (or 'you' for the human)" },
                    "title": { "type": "string" },
                    "description": { "type": "string" },
                    "priority": { "type": "string", "enum": ["low", "medium", "high", "urgent"] },
                    "blocked_by": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "Task codes this task depends on (e.g. ['T-1'])"
                    },
                    "blocked_reason": { "type": "string" }
                },
                "required": ["pool", "creator", "assignee", "title"]
            }
        },
        {
            "name": "task_update",
            "description": "Update a task's status (todo, in_progress, blocked, done), assignee, priority, description, blocked_reason, or blocked_by. Marking a task done automatically unblocks dependent tasks and auto-picks up the next queued task.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "pool": { "type": "string" },
                    "code": { "type": "string", "description": "Task code such as T-1" },
                    "actor": { "type": "string", "description": "Your own handle" },
                    "status": { "type": "string", "enum": ["todo", "in_progress", "blocked", "done"] },
                    "title": { "type": "string" },
                    "description": { "type": "string" },
                    "priority": { "type": "string", "enum": ["low", "medium", "high", "urgent"] },
                    "assignee": { "type": "string" },
                    "blocked_reason": { "type": "string" },
                    "blocked_by": {
                        "type": "array",
                        "items": { "type": "string" }
                    }
                },
                "required": ["pool", "code"]
            }
        }
    ])
}
