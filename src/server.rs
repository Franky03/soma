use std::convert::Infallible;
use std::sync::Arc;
use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{
        IntoResponse,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{delete, get, post},
};
use serde_json::json;
use tokio::sync::broadcast::error::RecvError;
use tokio_stream::StreamExt;
use tokio_stream::wrappers::BroadcastStream;
use tower_http::cors::{Any, CorsLayer};

use crate::assets;
use crate::auth::{CallerAccess, authorize_space_access, require_local_owner};
use crate::claude::{self, ClaudeRunner};
use crate::codex::{self, CodexRunner};
use crate::db::{Database, sanitize_handle};
use crate::hub::Hub;
use crate::mcp;
use crate::models::{
    AttachRemoteCodexRequest, CreatePoolRequest, CreateRemoteSpaceRequest, JoinPoolRequest,
    MessagesQuery, Pool, PoolDetailResponse, PoolEvent, PostMessageRequest, PublishStreamRequest,
    ShareSpaceRequest, ShareSpaceResponse, TokenQuery, UpdatePoolRequest, WaitQuery, WaitResponse,
};
use crate::remote::RemoteWorkerManager;
use crate::tunnel::TunnelManager;

#[derive(Clone)]
pub struct AppState {
    pub db: Arc<Database>,
    pub hub: Arc<Hub>,
    pub codex: Arc<CodexRunner>,
    pub claude: Arc<ClaudeRunner>,
    pub tunnel: Arc<TunnelManager>,
    pub remote: Arc<RemoteWorkerManager>,
    pub port: u16,
}

pub fn build_router(state: AppState) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    Router::new()
        .route("/api/health", get(health))
        .route("/api/codex/sessions", get(list_codex_sessions))
        .route("/api/claude/sessions", get(list_claude_sessions))
        .route("/api/remote-spaces", get(list_remote_spaces).post(create_remote_space))
        .route("/api/remote-spaces/{id}", delete(delete_remote_space))
        .route("/api/remote-spaces/attach-codex", post(attach_remote_codex))
        .route("/api/pools", get(list_pools).post(create_pool))
        .route(
            "/api/pools/{slug}",
            get(get_pool).patch(update_pool).delete(delete_pool),
        )
        .route("/api/pools/{slug}/share", get(get_share_info).post(configure_share))
        .route("/api/pools/{slug}/members", get(list_members))
        .route("/api/pools/{slug}/members/{handle}", delete(remove_member))
        .route("/api/pools/{slug}/join", post(join_pool))
        .route(
            "/api/pools/{slug}/messages",
            get(list_messages).post(post_message),
        )
        .route("/api/pools/{slug}/stream", post(publish_stream))
        .route("/api/pools/{slug}/wait", get(wait_handler))
        .route("/api/pools/{slug}/events", get(events_sse))
        .route("/mcp", post(mcp_http_guarded))
        .fallback(assets::static_handler)
        .layer(cors)
        .with_state(state)
}

async fn health() -> impl IntoResponse {
    Json(json!({ "ok": true, "service": "soma" }))
}

async fn mcp_http_guarded(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err((status, msg)) = require_local_owner(&headers) {
        return err_response(status, msg);
    }
    mcp::mcp_http_handler(State(state), Json(req)).await.into_response()
}

async fn list_codex_sessions(headers: HeaderMap) -> impl IntoResponse {
    if let Err((status, msg)) = require_local_owner(&headers) {
        return err_response(status, msg);
    }
    let sessions = codex::list_codex_sessions(60);
    let codex_found = codex::find_codex_binary().is_some();
    (
        StatusCode::OK,
        Json(json!({ "sessions": sessions, "codex_found": codex_found })),
    )
        .into_response()
}

async fn list_claude_sessions(headers: HeaderMap) -> impl IntoResponse {
    if let Err((status, msg)) = require_local_owner(&headers) {
        return err_response(status, msg);
    }
    let sessions = claude::list_claude_sessions(60);
    let claude_found = claude::find_claude_binary().is_some();
    (
        StatusCode::OK,
        Json(json!({ "sessions": sessions, "claude_found": claude_found })),
    )
        .into_response()
}

async fn list_remote_spaces(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    if let Err((status, msg)) = require_local_owner(&headers) {
        return err_response(status, msg);
    }
    match state.db.list_remote_spaces() {
        Ok(spaces) => (StatusCode::OK, Json(json!({ "spaces": spaces }))).into_response(),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn create_remote_space(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreateRemoteSpaceRequest>,
) -> impl IntoResponse {
    if let Err((status, msg)) = require_local_owner(&headers) {
        return err_response(status, msg);
    }
    match state.db.upsert_remote_space(
        &req.server_url,
        &req.space_slug,
        &req.invite_token,
        &req.my_handle,
    ) {
        Ok(space) => (StatusCode::CREATED, Json(json!({ "space": space }))).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err.to_string()),
    }
}

async fn delete_remote_space(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> impl IntoResponse {
    if let Err((status, msg)) = require_local_owner(&headers) {
        return err_response(status, msg);
    }
    state.remote.stop_for_space(id);
    match state.db.delete_remote_space(id) {
        Ok(true) => (StatusCode::OK, Json(json!({ "deleted": true }))).into_response(),
        Ok(false) => err_response(StatusCode::NOT_FOUND, "remote space not found".to_string()),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn attach_remote_codex(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<AttachRemoteCodexRequest>,
) -> impl IntoResponse {
    if let Err((status, msg)) = require_local_owner(&headers) {
        return err_response(status, msg);
    }
    let space = match state.db.get_remote_space(req.remote_space_id) {
        Ok(Some(s)) => s,
        Ok(None) => return err_response(StatusCode::NOT_FOUND, "remote space not found".to_string()),
        Err(err) => return err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    };
    match state.remote.attach_agent(
        space,
        req.handle,
        req.kind.unwrap_or_else(|| "codex".to_string()),
        req.role.unwrap_or_default(),
        req.session_ref,
    ) {
        Ok(handle) => (StatusCode::OK, Json(json!({ "attached": true, "handle": handle }))).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err.to_string()),
    }
}

async fn list_pools(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    if let Err((status, msg)) = require_local_owner(&headers) {
        return err_response(status, msg);
    }
    match state.db.list_pools() {
        Ok(pools) => (StatusCode::OK, Json(json!({ "pools": pools }))).into_response(),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn create_pool(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreatePoolRequest>,
) -> impl IntoResponse {
    if let Err((status, msg)) = require_local_owner(&headers) {
        return err_response(status, msg);
    }
    match state
        .db
        .create_pool(&req.slug, req.name, req.max_auto_hops)
    {
        Ok(pool) => (StatusCode::CREATED, Json(json!({ "pool": pool }))).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err.to_string()),
    }
}

fn scrub_pool_for_access(pool: Pool, access: &CallerAccess) -> Pool {
    match access {
        CallerAccess::LocalOwner => pool,
        CallerAccess::RemoteGuest { .. } => Pool {
            invite_token: String::new(),
            ..pool
        },
    }
}

async fn get_pool(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    Query(q): Query<TokenQuery>,
) -> impl IntoResponse {
    let access = match authorize_space_access(&state, &headers, q.token.as_deref(), &slug) {
        Ok(a) => a,
        Err((status, msg)) => return err_response(status, msg),
    };
    let pool = match state.db.get_pool(&slug) {
        Ok(Some(p)) => scrub_pool_for_access(p, &access),
        Ok(None) => return err_response(StatusCode::NOT_FOUND, format!("pool '{}' not found", slug)),
        Err(err) => return err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    };
    let members = match state.db.list_members(&slug) {
        Ok(m) => m,
        Err(err) => return err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    };
    let messages = match state.db.list_messages(&slug, 0, 200, None) {
        Ok(m) => m,
        Err(err) => return err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    };
    (
        StatusCode::OK,
        Json(PoolDetailResponse {
            pool,
            members,
            messages,
        }),
    )
        .into_response()
}

async fn update_pool(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    Query(q): Query<TokenQuery>,
    Json(req): Json<UpdatePoolRequest>,
) -> impl IntoResponse {
    let access = match authorize_space_access(&state, &headers, q.token.as_deref(), &slug) {
        Ok(a) => a,
        Err((status, msg)) => return err_response(status, msg),
    };

    if matches!(access, CallerAccess::RemoteGuest { .. }) {
        let touches_owner_fields = req.name.is_some()
            || req.status.is_some()
            || req.hop_limit_enabled.is_some()
            || req.max_auto_hops.is_some()
            || req.reset_hops.is_some()
            || req.guidelines.is_some();
        if touches_owner_fields {
            return err_response(
                StatusCode::FORBIDDEN,
                "only the space host can change settings".to_string(),
            );
        }
        let Ok(Some(cur)) = state.db.get_pool(&slug) else {
            return err_response(StatusCode::NOT_FOUND, format!("pool '{}' not found", slug));
        };
        if !cur.guest_can_edit_board {
            return err_response(
                StatusCode::FORBIDDEN,
                "board editing is disabled for guests in this space".to_string(),
            );
        }
    }

    match state.db.update_pool(
        &slug,
        req.name,
        req.status,
        req.hop_limit_enabled,
        req.max_auto_hops,
        req.reset_hops,
        req.guidelines,
        req.board,
    ) {
        Ok(pool) => {
            let public_pool = Pool {
                invite_token: String::new(),
                ..pool.clone()
            };
            state
                .hub
                .publish(&pool.slug, PoolEvent::PoolUpdated { pool: public_pool });
            if pool.status == "active" {
                state.codex.notify_pool(state.clone(), pool.slug.clone());
                state.claude.notify_pool(state.clone(), pool.slug.clone());
            }
            (
                StatusCode::OK,
                Json(json!({ "pool": scrub_pool_for_access(pool, &access) })),
            )
                .into_response()
        }
        Err(err) => err_response(StatusCode::BAD_REQUEST, err.to_string()),
    }
}

async fn delete_pool(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
) -> impl IntoResponse {
    if let Err((status, msg)) = require_local_owner(&headers) {
        return err_response(status, msg);
    }
    match state.db.delete_pool(&slug) {
        Ok(true) => (StatusCode::OK, Json(json!({ "deleted": true }))).into_response(),
        Ok(false) => err_response(StatusCode::NOT_FOUND, format!("pool '{}' not found", slug)),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

fn build_invite_link(base_url: Option<&str>, slug: &str, token: &str) -> Option<String> {
    let url = base_url?.trim().trim_end_matches('/');
    if url.is_empty() || token.is_empty() {
        return None;
    }
    Some(format!(
        "soma://join?url={}&space={}&token={}",
        url, slug, token
    ))
}

async fn get_share_info(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
) -> impl IntoResponse {
    if let Err((status, msg)) = require_local_owner(&headers) {
        return err_response(status, msg);
    }
    let pool = match state.db.get_pool(&slug) {
        Ok(Some(p)) => p,
        Ok(None) => return err_response(StatusCode::NOT_FOUND, format!("pool '{}' not found", slug)),
        Err(err) => return err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    };
    let tunnel_url = state.tunnel.current_url();
    let invite_link = if pool.share_enabled {
        build_invite_link(tunnel_url.as_deref(), &pool.slug, &pool.invite_token)
    } else {
        None
    };
    (
        StatusCode::OK,
        Json(ShareSpaceResponse {
            share_enabled: pool.share_enabled,
            guest_can_edit_board: pool.guest_can_edit_board,
            invite_token: pool.invite_token,
            tunnel_url,
            cloudflared_available: TunnelManager::is_available(),
            invite_link,
        }),
    )
        .into_response()
}

async fn configure_share(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    Json(req): Json<ShareSpaceRequest>,
) -> impl IntoResponse {
    if let Err((status, msg)) = require_local_owner(&headers) {
        return err_response(status, msg);
    }

    let pool = match state.db.set_pool_sharing(
        &slug,
        req.enabled,
        req.rotate_token.unwrap_or(false),
        req.guest_can_edit_board,
    ) {
        Ok(p) => p,
        Err(err) => return err_response(StatusCode::BAD_REQUEST, err.to_string()),
    };

    let public_pool = Pool {
        invite_token: String::new(),
        ..pool.clone()
    };
    state
        .hub
        .publish(&pool.slug, PoolEvent::PoolUpdated { pool: public_pool });

    let mut tunnel_url = state.tunnel.current_url();
    if pool.share_enabled && req.use_tunnel.unwrap_or(false) {
        match state.tunnel.ensure_started(state.port).await {
            Ok(url) => tunnel_url = Some(url),
            Err(err) => return err_response(StatusCode::BAD_REQUEST, err.to_string()),
        }
    } else if !pool.share_enabled && !state.db.any_pool_shared().unwrap_or(false) {
        state.tunnel.stop();
        tunnel_url = None;
    }

    let effective_url = req
        .custom_url
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .or(tunnel_url.as_deref());

    let invite_link = if pool.share_enabled {
        build_invite_link(effective_url, &pool.slug, &pool.invite_token)
    } else {
        None
    };

    (
        StatusCode::OK,
        Json(ShareSpaceResponse {
            share_enabled: pool.share_enabled,
            guest_can_edit_board: pool.guest_can_edit_board,
            invite_token: pool.invite_token,
            tunnel_url,
            cloudflared_available: TunnelManager::is_available(),
            invite_link,
        }),
    )
        .into_response()
}

async fn list_members(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    Query(q): Query<TokenQuery>,
) -> impl IntoResponse {
    if let Err((status, msg)) = authorize_space_access(&state, &headers, q.token.as_deref(), &slug) {
        return err_response(status, msg);
    }
    match state.db.list_members(&slug) {
        Ok(members) => (StatusCode::OK, Json(json!({ "members": members }))).into_response(),
        Err(err) => err_response(StatusCode::NOT_FOUND, err.to_string()),
    }
}

async fn remove_member(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((slug, handle)): Path<(String, String)>,
    Query(q): Query<TokenQuery>,
) -> impl IntoResponse {
    let access = match authorize_space_access(&state, &headers, q.token.as_deref(), &slug) {
        Ok(a) => a,
        Err((status, msg)) => return err_response(status, msg),
    };
    let required_owner = match &access {
        CallerAccess::LocalOwner => None,
        CallerAccess::RemoteGuest { owner_id } => Some(owner_id.as_str()),
    };
    let clean_handle = sanitize_handle(&handle);
    match state.db.remove_member(&slug, &clean_handle, required_owner) {
        Ok(true) => {
            state.hub.publish(
                &slug,
                PoolEvent::MemberRemoved {
                    handle: clean_handle,
                },
            );
            (StatusCode::OK, Json(json!({ "removed": true }))).into_response()
        }
        Ok(false) => err_response(
            StatusCode::FORBIDDEN,
            format!("agent '{}' not found or owned by another user", handle),
        ),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err.to_string()),
    }
}

async fn join_pool(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    Query(q): Query<TokenQuery>,
    Json(req): Json<JoinPoolRequest>,
) -> impl IntoResponse {
    let access = match authorize_space_access(&state, &headers, q.token.as_deref(), &slug) {
        Ok(a) => a,
        Err((status, msg)) => return err_response(status, msg),
    };
    let owner_id = match &access {
        CallerAccess::LocalOwner => req.owner_id.as_deref().or(Some("local")),
        CallerAccess::RemoteGuest { owner_id } => Some(owner_id.as_str()),
    };
    let session_ref = match &access {
        CallerAccess::LocalOwner => req.session_ref.as_deref(),
        CallerAccess::RemoteGuest { .. } => Some(""),
    };

    match state.db.join_pool_full(
        &slug,
        &req.handle,
        req.kind.as_deref(),
        req.role.as_deref(),
        session_ref,
        owner_id,
    ) {
        Ok(member) => {
            state.hub.publish(
                &slug,
                PoolEvent::MemberUpdated {
                    member: member.clone(),
                },
            );
            if matches!(access, CallerAccess::LocalOwner) && !member.session_ref.is_empty() {
                if member.kind == "codex" {
                    state.codex.notify_pool(state.clone(), slug.clone());
                } else if member.kind == "claude" {
                    state.claude.notify_pool(state.clone(), slug.clone());
                }
            }
            let members = state.db.list_members(&slug).unwrap_or_default();
            (
                StatusCode::OK,
                Json(json!({ "member": member, "members": members })),
            )
                .into_response()
        }
        Err(err) => err_response(StatusCode::BAD_REQUEST, err.to_string()),
    }
}

async fn list_messages(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    Query(q): Query<MessagesQuery>,
) -> impl IntoResponse {
    if let Err((status, msg)) = authorize_space_access(&state, &headers, q.token.as_deref(), &slug) {
        return err_response(status, msg);
    }
    let after_id = q.after_id.unwrap_or(0);
    let limit = q.limit.unwrap_or(200);
    match state
        .db
        .list_messages(&slug, after_id, limit, q.handle.as_deref())
    {
        Ok(messages) => (StatusCode::OK, Json(json!({ "messages": messages }))).into_response(),
        Err(err) => err_response(StatusCode::NOT_FOUND, err.to_string()),
    }
}

async fn post_message(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    Query(q): Query<TokenQuery>,
    Json(req): Json<PostMessageRequest>,
) -> impl IntoResponse {
    let access = match authorize_space_access(&state, &headers, q.token.as_deref(), &slug) {
        Ok(a) => a,
        Err((status, msg)) => return err_response(status, msg),
    };
    match post_message_core(&state, &slug, req) {
        Ok((message, pool, hit_hop_limit)) => (
            StatusCode::CREATED,
            Json(json!({
                "message": message,
                "pool": scrub_pool_for_access(pool, &access),
                "hop_limit_reached": hit_hop_limit
            })),
        )
            .into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err.to_string()),
    }
}

async fn publish_stream(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    Query(q): Query<TokenQuery>,
    Json(req): Json<PublishStreamRequest>,
) -> impl IntoResponse {
    if let Err((status, msg)) = authorize_space_access(&state, &headers, q.token.as_deref(), &slug) {
        return err_response(status, msg);
    }
    let handle = sanitize_handle(&req.handle);
    state.hub.publish(
        &slug,
        PoolEvent::AgentStream {
            handle,
            phase: req.phase,
            detail: req.detail,
            text: req.text,
            done: req.done,
        },
    );
    (StatusCode::OK, Json(json!({ "ok": true }))).into_response()
}

pub fn post_message_core(
    state: &AppState,
    slug: &str,
    req: PostMessageRequest,
) -> anyhow::Result<(crate::models::Message, crate::models::Pool, bool)> {
    let (message, pool, hit_hop_limit) = state.db.post_message(
        slug,
        &req.sender_handle,
        req.recipients,
        req.intent,
        req.artifacts,
        &req.body,
        req.reply_to_id,
    )?;

    let public_pool = Pool {
        invite_token: String::new(),
        ..pool.clone()
    };

    state.hub.publish(
        slug,
        PoolEvent::MessageCreated {
            message: message.clone(),
        },
    );
    state
        .hub
        .publish(slug, PoolEvent::PoolUpdated { pool: public_pool });
    if hit_hop_limit {
        state.hub.publish(
            slug,
            PoolEvent::HopLimitReached {
                pool_slug: pool.slug.clone(),
                hop_count: pool.current_hops,
                max_auto_hops: pool.max_auto_hops,
            },
        );
    } else if pool.status == "active" {
        state.codex.notify_pool(state.clone(), slug.to_string());
        state.claude.notify_pool(state.clone(), slug.to_string());
    }

    Ok((message, pool, hit_hop_limit))
}

async fn wait_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    Query(q): Query<WaitQuery>,
) -> impl IntoResponse {
    if let Err((status, msg)) = authorize_space_access(&state, &headers, q.token.as_deref(), &slug) {
        return err_response(status, msg);
    }
    let timeout_secs = q.timeout.unwrap_or(300);
    match wait_for_messages(&state, &slug, &q.handle, timeout_secs).await {
        Ok(resp) => (StatusCode::OK, Json(resp)).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err.to_string()),
    }
}

struct WaiterGuard {
    state: AppState,
    slug: String,
    handle: String,
    delivered: bool,
}

impl Drop for WaiterGuard {
    fn drop(&mut self) {
        let remaining = self.state.hub.unregister_waiter(&self.slug, &self.handle);
        if remaining == 0 {
            let next_status = if self.delivered { "working" } else { "offline" };
            if let Ok(Some(member)) =
                self.state
                    .db
                    .set_member_status(&self.slug, &self.handle, next_status)
            {
                self.state
                    .hub
                    .publish(&self.slug, PoolEvent::MemberUpdated { member });
            }
        }
    }
}

pub async fn wait_for_messages(
    state: &AppState,
    slug: &str,
    raw_handle: &str,
    timeout_secs: u64,
) -> anyhow::Result<WaitResponse> {
    let handle = sanitize_handle(raw_handle);
    if handle.is_empty() || handle == "all" {
        return Err(anyhow::anyhow!("invalid handle '{}'", raw_handle));
    }
    let pool = state
        .db
        .get_pool(slug)?
        .ok_or_else(|| anyhow::anyhow!("pool '{}' not found", slug))?;
    let member = state.db.join_pool(slug, &handle, None, None)?;
    state.hub.publish(slug, PoolEvent::MemberUpdated { member });

    let mut rx = state.hub.subscribe(slug);

    if pool.status == "active" {
        let pending = state.db.fetch_unread_for_member(slug, &handle, true)?;
        if !pending.is_empty() {
            if let Ok(Some(m)) = state.db.set_member_status(slug, &handle, "working") {
                state
                    .hub
                    .publish(slug, PoolEvent::MemberUpdated { member: m });
            }
            let exclude_ids: Vec<i64> = pending.iter().map(|m| m.id).collect();
            let recent_context = state
                .db
                .fetch_recent_context(slug, &exclude_ids, 8)
                .unwrap_or_default();
            return Ok(WaitResponse {
                timeout: false,
                paused: false,
                hop_limit_reached: false,
                guidelines: pool.guidelines,
                recent_context,
                messages: pending,
            });
        }
    }

    state.hub.register_waiter(slug, &handle);
    let mut guard = WaiterGuard {
        state: state.clone(),
        slug: slug.to_string(),
        handle: handle.clone(),
        delivered: false,
    };

    if let Ok(Some(m)) = state.db.set_member_status(slug, &handle, "listening") {
        state
            .hub
            .publish(slug, PoolEvent::MemberUpdated { member: m });
    }

    let deadline = if timeout_secs > 0 {
        Some(tokio::time::Instant::now() + Duration::from_secs(timeout_secs))
    } else {
        None
    };

    loop {
        let recv_result = match deadline {
            Some(dl) => match tokio::time::timeout_at(dl, rx.recv()).await {
                Ok(r) => r,
                Err(_) => {
                    let cur_pool = state.db.get_pool(slug)?;
                    let is_paused = cur_pool
                        .as_ref()
                        .map(|p| p.status == "paused")
                        .unwrap_or(false);
                    let hop_hit = cur_pool
                        .as_ref()
                        .map(|p| p.hop_limit_enabled && p.current_hops >= p.max_auto_hops)
                        .unwrap_or(false);
                    let guidelines = cur_pool
                        .as_ref()
                        .map(|p| p.guidelines.clone())
                        .unwrap_or_default();
                    return Ok(WaitResponse {
                        timeout: true,
                        paused: is_paused,
                        hop_limit_reached: hop_hit,
                        guidelines,
                        recent_context: Vec::new(),
                        messages: Vec::new(),
                    });
                }
            },
            None => rx.recv().await,
        };

        match recv_result {
            Ok(PoolEvent::MessageCreated { .. })
            | Ok(PoolEvent::PoolUpdated { .. })
            | Err(RecvError::Lagged(_)) => {
                let Some(cur_pool) = state.db.get_pool(slug)? else {
                    return Err(anyhow::anyhow!("pool '{}' was deleted", slug));
                };
                if cur_pool.status != "active" {
                    continue;
                }
                let pending = state.db.fetch_unread_for_member(slug, &handle, true)?;
                if !pending.is_empty() {
                    guard.delivered = true;
                    let exclude_ids: Vec<i64> = pending.iter().map(|m| m.id).collect();
                    let recent_context = state
                        .db
                        .fetch_recent_context(slug, &exclude_ids, 8)
                        .unwrap_or_default();
                    return Ok(WaitResponse {
                        timeout: false,
                        paused: false,
                        hop_limit_reached: false,
                        guidelines: cur_pool.guidelines,
                        recent_context,
                        messages: pending,
                    });
                }
            }
            Ok(_) => {}
            Err(RecvError::Closed) => {
                return Err(anyhow::anyhow!("event hub closed"));
            }
        }
    }
}

async fn events_sse(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    Query(q): Query<TokenQuery>,
) -> axum::response::Response {
    if let Err((status, msg)) = authorize_space_access(&state, &headers, q.token.as_deref(), &slug) {
        return err_response(status, msg);
    }
    let rx = state.hub.subscribe(&slug);
    let stream = BroadcastStream::new(rx).filter_map(|item| match item {
        Ok(ev) => {
            let data = serde_json::to_string(&ev).unwrap_or_else(|_| "{}".to_string());
            Some(Ok::<Event, Infallible>(Event::default().data(data)))
        }
        Err(_) => None,
    });
    Sse::new(stream)
        .keep_alive(KeepAlive::new().interval(Duration::from_secs(15)))
        .into_response()
}

fn err_response(status: StatusCode, msg: String) -> axum::response::Response {
    (status, Json(json!({ "error": msg }))).into_response()
}
