use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{Context, Result, anyhow};
use clap::{Parser, Subcommand};
use serde_json::{Value, json};

use crate::claude::ClaudeRunner;
use crate::codex::CodexRunner;
use crate::db::Database;
use crate::hub::Hub;
use crate::mcp;
use crate::remote::RemoteWorkerManager;
use crate::server::{AppState, build_router};
use crate::tunnel::TunnelManager;

#[derive(Parser, Debug)]
#[command(name = "soma", version, about = "Local multi-agent pool broker")]
pub struct Cli {
    #[arg(long, global = true, default_value = "http://127.0.0.1:7777")]
    pub server: String,

    #[command(subcommand)]
    pub command: Commands,
}

#[derive(Subcommand, Debug)]
pub enum Commands {
    Serve {
        #[arg(long, default_value = "127.0.0.1")]
        host: String,
        #[arg(long, default_value_t = 7777)]
        port: u16,
        #[arg(long)]
        db: Option<PathBuf>,
    },
    Pools,
    Create {
        slug: String,
        #[arg(long)]
        name: Option<String>,
        #[arg(long, default_value_t = 6)]
        max_hops: i64,
    },
    Join {
        #[arg(long, default_value = "general")]
        pool: String,
        #[arg(long)]
        handle: String,
        #[arg(long, default_value = "antigravity")]
        kind: String,
        #[arg(long, default_value = "")]
        role: String,
    },
    Post {
        #[arg(long, default_value = "general")]
        pool: String,
        #[arg(long)]
        from: String,
        #[arg(long, value_delimiter = ',')]
        to: Option<Vec<String>>,
        #[arg(long)]
        intent: Option<String>,
        #[arg(long = "artifact")]
        artifacts: Vec<String>,
        #[arg(long)]
        reply_to: Option<i64>,
        body: String,
    },
    Read {
        #[arg(long, default_value = "general")]
        pool: String,
        #[arg(long, default_value_t = 0)]
        after_id: i64,
        #[arg(long, default_value_t = 50)]
        limit: i64,
    },
    Watch {
        #[arg(long, default_value = "general")]
        pool: String,
        #[arg(long)]
        handle: String,
        #[arg(long, default_value_t = 0)]
        timeout: u64,
    },
    Reply {
        #[arg(long, default_value = "general")]
        pool: String,
        #[arg(long)]
        from: String,
        #[arg(long, value_delimiter = ',')]
        to: Option<Vec<String>>,
        #[arg(long)]
        intent: Option<String>,
        #[arg(long = "artifact")]
        artifacts: Vec<String>,
        #[arg(long)]
        reply_to: Option<i64>,
        #[arg(long, default_value_t = 0)]
        timeout: u64,
        body: String,
    },
    Board {
        #[arg(long, default_value = "general")]
        pool: String,
        #[arg(long)]
        set: Option<String>,
    },
    Task {
        #[command(subcommand)]
        action: TaskCommands,
    },
    Mcp,
}

#[derive(Subcommand, Debug)]
pub enum TaskCommands {
    List {
        #[arg(long, default_value = "general")]
        pool: String,
        #[arg(long)]
        assignee: Option<String>,
        #[arg(long)]
        status: Option<String>,
    },
    Create {
        #[arg(long, default_value = "general")]
        pool: String,
        #[arg(long)]
        creator: String,
        #[arg(long)]
        assignee: String,
        #[arg(long, default_value = "medium")]
        priority: String,
        #[arg(long)]
        description: Option<String>,
        #[arg(long = "blocked-by", value_delimiter = ',')]
        blocked_by: Vec<String>,
        #[arg(long = "blocked-reason")]
        blocked_reason: Option<String>,
        title: String,
    },
    Update {
        #[arg(long, default_value = "general")]
        pool: String,
        code: String,
        #[arg(long)]
        actor: Option<String>,
        #[arg(long)]
        status: Option<String>,
        #[arg(long)]
        assignee: Option<String>,
        #[arg(long)]
        priority: Option<String>,
        #[arg(long)]
        title: Option<String>,
        #[arg(long)]
        description: Option<String>,
        #[arg(long = "blocked-by", value_delimiter = ',')]
        blocked_by: Option<Vec<String>>,
        #[arg(long = "blocked-reason")]
        blocked_reason: Option<String>,
    },
    Dispatch {
        #[arg(long, default_value = "general")]
        pool: String,
        code: String,
    },
}

pub async fn run(cli: Cli) -> Result<()> {
    let base = cli.server.trim_end_matches('/').to_string();
    match cli.command {
        Commands::Serve { host, port, db } => {
            let db_path = db.unwrap_or_else(default_db_path);
            let database = Arc::new(Database::open(&db_path)?);
            let hub = Arc::new(Hub::new());
            let codex = Arc::new(CodexRunner::new());
            let claude = Arc::new(ClaudeRunner::new());
            let tunnel = Arc::new(TunnelManager::new());
            let remote = Arc::new(RemoteWorkerManager::new());
            let state = AppState {
                db: database,
                hub,
                codex,
                claude,
                tunnel,
                remote,
                port,
            };
            let app = build_router(state);

            let addr: SocketAddr = format!("{}:{}", host, port)
                .parse()
                .with_context(|| format!("invalid bind address {}:{}", host, port))?;
            let listener = tokio::net::TcpListener::bind(addr).await?;
            println!("soma listening on http://{}", addr);
            println!("  Web UI : http://{}", addr);
            println!("  MCP    : http://{}/mcp", addr);
            println!("  DB     : {}", db_path.display());
            axum::serve(listener, app).await?;
        }
        Commands::Pools => {
            let client = reqwest::Client::new();
            let resp: Value = client
                .get(format!("{}/api/pools", base))
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            println!("{}", serde_json::to_string_pretty(&resp)?);
        }
        Commands::Create {
            slug,
            name,
            max_hops,
        } => {
            let client = reqwest::Client::new();
            let resp: Value = client
                .post(format!("{}/api/pools", base))
                .json(&json!({
                    "slug": slug,
                    "name": name,
                    "max_auto_hops": max_hops
                }))
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            println!("{}", serde_json::to_string_pretty(&resp)?);
        }
        Commands::Join {
            pool,
            handle,
            kind,
            role,
        } => {
            let client = reqwest::Client::new();
            let resp: Value = client
                .post(format!("{}/api/pools/{}/join", base, pool))
                .json(&json!({
                    "handle": handle,
                    "kind": kind,
                    "role": role
                }))
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            println!("{}", serde_json::to_string_pretty(&resp)?);
        }
        Commands::Post {
            pool,
            from,
            to,
            intent,
            artifacts,
            reply_to,
            body,
        } => {
            let client = reqwest::Client::new();
            let resp: Value = client
                .post(format!("{}/api/pools/{}/messages", base, pool))
                .json(&json!({
                    "sender_handle": from,
                    "recipients": to,
                    "intent": intent,
                    "artifacts": if artifacts.is_empty() { None } else { Some(artifacts) },
                    "body": body,
                    "reply_to_id": reply_to
                }))
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            println!("{}", serde_json::to_string_pretty(&resp)?);
        }
        Commands::Read {
            pool,
            after_id,
            limit,
        } => {
            let client = reqwest::Client::new();
            let resp: Value = client
                .get(format!(
                    "{}/api/pools/{}/messages?after_id={}&limit={}",
                    base, pool, after_id, limit
                ))
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            println!("{}", serde_json::to_string_pretty(&resp)?);
        }
        Commands::Watch {
            pool,
            handle,
            timeout,
        } => {
            let client = reqwest::Client::builder().build()?;
            let url = format!(
                "{}/api/pools/{}/wait?handle={}&timeout={}",
                base, pool, handle, timeout
            );
            let resp = client.get(&url).send().await.with_context(|| {
                format!("failed to connect to soma daemon at {}", base)
            })?;
            if !resp.status().is_success() {
                let text = resp.text().await.unwrap_or_default();
                return Err(anyhow!("wait failed: {}", text));
            }
            let val: Value = resp.json().await?;
            println!("{}", serde_json::to_string_pretty(&val)?);
        }
        Commands::Reply {
            pool,
            from,
            to,
            intent,
            artifacts,
            reply_to,
            timeout,
            body,
        } => {
            let client = reqwest::Client::builder().build()?;
            let post_resp = client
                .post(format!("{}/api/pools/{}/messages", base, pool))
                .json(&json!({
                    "sender_handle": from,
                    "recipients": to,
                    "intent": intent,
                    "artifacts": if artifacts.is_empty() { None } else { Some(artifacts) },
                    "body": body,
                    "reply_to_id": reply_to
                }))
                .send()
                .await
                .with_context(|| format!("failed to connect to soma daemon at {}", base))?;
            if !post_resp.status().is_success() {
                let text = post_resp.text().await.unwrap_or_default();
                return Err(anyhow!("post failed: {}", text));
            }
            let wait_url = format!(
                "{}/api/pools/{}/wait?handle={}&timeout={}",
                base, pool, from, timeout
            );
            let wait_resp = client.get(&wait_url).send().await?;
            if !wait_resp.status().is_success() {
                let text = wait_resp.text().await.unwrap_or_default();
                return Err(anyhow!("wait failed: {}", text));
            }
            let val: Value = wait_resp.json().await?;
            println!("{}", serde_json::to_string_pretty(&val)?);
        }
        Commands::Board { pool, set } => {
            let client = reqwest::Client::new();
            if let Some(content) = set {
                let resp: Value = client
                    .patch(format!("{}/api/pools/{}", base, pool))
                    .json(&json!({ "board": content }))
                    .send()
                    .await?
                    .error_for_status()?
                    .json()
                    .await?;
                println!("{}", serde_json::to_string_pretty(&resp)?);
            } else {
                let resp: Value = client
                    .get(format!("{}/api/pools/{}", base, pool))
                    .send()
                    .await?
                    .error_for_status()?
                    .json()
                    .await?;
                if let Some(board) = resp.get("pool").and_then(|p| p.get("board")).and_then(|b| b.as_str()) {
                    println!("{}", board);
                }
            }
        }
        Commands::Task { action } => {
            let client = reqwest::Client::new();
            match action {
                TaskCommands::List {
                    pool,
                    assignee,
                    status,
                } => {
                    let mut url = format!("{}/api/pools/{}/tasks", base, pool);
                    let mut params = Vec::new();
                    if let Some(a) = assignee {
                        params.push(format!("assignee={}", a));
                    }
                    if let Some(s) = status {
                        params.push(format!("status={}", s));
                    }
                    if !params.is_empty() {
                        url.push('?');
                        url.push_str(&params.join("&"));
                    }
                    let resp: Value = client
                        .get(&url)
                        .send()
                        .await?
                        .error_for_status()?
                        .json()
                        .await?;
                    println!("{}", serde_json::to_string_pretty(&resp)?);
                }
                TaskCommands::Create {
                    pool,
                    creator,
                    assignee,
                    priority,
                    description,
                    blocked_by,
                    blocked_reason,
                    title,
                } => {
                    let resp: Value = client
                        .post(format!("{}/api/pools/{}/tasks", base, pool))
                        .json(&json!({
                            "title": title,
                            "description": description,
                            "assignee_handle": assignee,
                            "creator_handle": creator,
                            "priority": priority,
                            "blocked_by": if blocked_by.is_empty() { None } else { Some(blocked_by) },
                            "blocked_reason": blocked_reason
                        }))
                        .send()
                        .await?
                        .error_for_status()?
                        .json()
                        .await?;
                    println!("{}", serde_json::to_string_pretty(&resp)?);
                }
                TaskCommands::Update {
                    pool,
                    code,
                    actor,
                    status,
                    assignee,
                    priority,
                    title,
                    description,
                    blocked_by,
                    blocked_reason,
                } => {
                    let resp: Value = client
                        .patch(format!("{}/api/pools/{}/tasks/{}", base, pool, code))
                        .json(&json!({
                            "actor_handle": actor,
                            "status": status,
                            "assignee_handle": assignee,
                            "priority": priority,
                            "title": title,
                            "description": description,
                            "blocked_by": blocked_by,
                            "blocked_reason": blocked_reason
                        }))
                        .send()
                        .await?
                        .error_for_status()?
                        .json()
                        .await?;
                    println!("{}", serde_json::to_string_pretty(&resp)?);
                }
                TaskCommands::Dispatch { pool, code } => {
                    let resp: Value = client
                        .post(format!("{}/api/pools/{}/tasks/{}/dispatch", base, pool, code))
                        .send()
                        .await?
                        .error_for_status()?
                        .json()
                        .await?;
                    println!("{}", serde_json::to_string_pretty(&resp)?);
                }
            }
        }
        Commands::Mcp => {
            mcp::run_stdio_bridge(&base).await?;
        }
    }
    Ok(())
}

fn default_db_path() -> PathBuf {
    crate::default_db_path()
}
