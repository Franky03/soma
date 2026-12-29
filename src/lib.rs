pub mod assets;
pub mod auth;
pub mod claude;
pub mod cli;
pub mod codex;
pub mod db;
pub mod hub;
pub mod mcp;
pub mod models;
pub mod remote;
pub mod server;
pub mod tunnel;

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{Context, Result};

use crate::claude::ClaudeRunner;
use crate::codex::CodexRunner;
use crate::db::Database;
use crate::hub::Hub;
use crate::remote::RemoteWorkerManager;
use crate::server::{AppState, build_router};
use crate::tunnel::TunnelManager;

pub fn default_db_path() -> PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        PathBuf::from(home).join(".soma").join("pool.db")
    } else {
        PathBuf::from(".soma").join("pool.db")
    }
}

pub async fn start_server(host: &str, port: u16, db_path: PathBuf) -> Result<()> {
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
    tracing::info!("soma listening on http://{}", addr);
    axum::serve(listener, app).await?;
    Ok(())
}
