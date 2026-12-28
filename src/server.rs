use std::convert::Infallible;
use std::sync::Arc;
use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    response::{
        IntoResponse,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{delete, get, post},
};
use futures_util::stream::Stream;
use serde_json::json;
use tokio::sync::broadcast::error::RecvError;
use tokio_stream::StreamExt;
use tokio_stream::wrappers::BroadcastStream;
use tower_http::cors::{Any, CorsLayer};

use crate::assets;
use crate::codex::{self, CodexRunner};
use crate::db::{Database, sanitize_handle};
use crate::hub::Hub;
use crate::mcp;
use crate::models::{
    CreatePoolRequest, JoinPoolRequest, MessagesQuery, PoolDetailResponse, PoolEvent,
    PostMessageRequest, UpdatePoolRequest, WaitQuery, WaitResponse,
};

#[derive(Clone)]
pub struct AppState {
    pub db: Arc<Database>,
    pub hub: Arc<Hub>,
    pub codex: Arc<CodexRunner>,
}

pub fn build_router(state: AppState) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    Router::new()
        .route("/api/health", get(health))
        .route("/api/codex/sessions", get(list_codex_sessions))
        .route("/api/pools", get(list_pools).post(create_pool))
        .route(
            "/api/pools/{slug}",
            get(get_pool).patch(update_pool).delete(delete_pool),
        )
        .route("/api/pools/{slug}/members", get(list_members))
        .route("/api/pools/{slug}/members/{handle}", delete(remove_member))
        .route("/api/pools/{slug}/join", post(join_pool))
        .route(
            "/api/pools/{slug}/messages",
            get(list_messages).post(post_message),
        )
        .route("/api/pools/{slug}/wait", get(wait_handler))
        .route("/api/pools/{slug}/events", get(events_sse))
        .route("/mcp", post(mcp::mcp_http_handler))
        .fallback(assets::static_handler)
        .layer(cors)
        .with_state(state)
}

async fn health() -> impl IntoResponse {
    Json(json!({ "ok": true, "service": "soma" }))
}

async fn list_codex_sessions() -> impl IntoResponse {
    let sessions = codex::list_codex_sessions(60);
    let codex_found = codex::find_codex_binary().is_some();
    (
        StatusCode::OK,
        Json(json!({ "sessions": sessions, "codex_found": codex_found })),
    )
}

async fn list_pools(State(state): State<AppState>) -> impl IntoResponse {
    match state.db.list_pools() {
        Ok(pools) => (StatusCode::OK, Json(json!({ "pools": pools }))).into_response(),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn create_pool(
    State(state): State<AppState>,
    Json(req): Json<CreatePoolRequest>,
) -> impl IntoResponse {
    match state
        .db
        .create_pool(&req.slug, req.name, req.max_auto_hops)
    {
        Ok(pool) => (StatusCode::CREATED, Json(json!({ "pool": pool }))).into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err.to_string()),
    }
}

async fn get_pool(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> impl IntoResponse {
    let pool = match state.db.get_pool(&slug) {
        Ok(Some(p)) => p,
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
    Path(slug): Path<String>,
    Json(req): Json<UpdatePoolRequest>,
) -> impl IntoResponse {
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
            state
                .hub
                .publish(&pool.slug, PoolEvent::PoolUpdated { pool: pool.clone() });
            if pool.status == "active" {
                state.codex.notify_pool(state.clone(), pool.slug.clone());
            }
            (StatusCode::OK, Json(json!({ "pool": pool }))).into_response()
        }
        Err(err) => err_response(StatusCode::BAD_REQUEST, err.to_string()),
    }
}

async fn delete_pool(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> impl IntoResponse {
    match state.db.delete_pool(&slug) {
        Ok(true) => (StatusCode::OK, Json(json!({ "deleted": true }))).into_response(),
        Ok(false) => err_response(StatusCode::NOT_FOUND, format!("pool '{}' not found", slug)),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn list_members(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> impl IntoResponse {
    match state.db.list_members(&slug) {
        Ok(members) => (StatusCode::OK, Json(json!({ "members": members }))).into_response(),
        Err(err) => err_response(StatusCode::NOT_FOUND, err.to_string()),
    }
}

async fn remove_member(
    State(state): State<AppState>,
    Path((slug, handle)): Path<(String, String)>,
) -> impl IntoResponse {
    let clean_handle = sanitize_handle(&handle);
    match state.db.remove_member(&slug, &clean_handle) {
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
            StatusCode::NOT_FOUND,
            format!("agent '{}' not found or cannot be removed", handle),
        ),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err.to_string()),
    }
}

async fn join_pool(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    Json(req): Json<JoinPoolRequest>,
) -> impl IntoResponse {
    match state.db.join_pool_with_session(
        &slug,
        &req.handle,
        req.kind.as_deref(),
        req.role.as_deref(),
        req.session_ref.as_deref(),
    ) {
        Ok(member) => {
            state.hub.publish(
                &slug,
                PoolEvent::MemberUpdated {
                    member: member.clone(),
                },
            );
            if !member.session_ref.is_empty() && member.kind == "codex" {
                state.codex.notify_pool(state.clone(), slug.clone());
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
    Path(slug): Path<String>,
    Query(q): Query<MessagesQuery>,
) -> impl IntoResponse {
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
    Path(slug): Path<String>,
    Json(req): Json<PostMessageRequest>,
) -> impl IntoResponse {
    match post_message_core(&state, &slug, req) {
        Ok((message, pool, hit_hop_limit)) => (
            StatusCode::CREATED,
            Json(json!({
                "message": message,
                "pool": pool,
                "hop_limit_reached": hit_hop_limit
            })),
        )
            .into_response(),
        Err(err) => err_response(StatusCode::BAD_REQUEST, err.to_string()),
    }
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

    state.hub.publish(
        slug,
        PoolEvent::MessageCreated {
            message: message.clone(),
        },
    );
    state
        .hub
        .publish(slug, PoolEvent::PoolUpdated { pool: pool.clone() });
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
    }

    Ok((message, pool, hit_hop_limit))
}

async fn wait_handler(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    Query(q): Query<WaitQuery>,
) -> impl IntoResponse {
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
    Path(slug): Path<String>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let rx = state.hub.subscribe(&slug);
    let stream = BroadcastStream::new(rx).filter_map(|item| match item {
        Ok(ev) => {
            let data = serde_json::to_string(&ev).unwrap_or_else(|_| "{}".to_string());
            Some(Ok(Event::default().data(data)))
        }
        Err(_) => None,
    });
    Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15)))
}

fn err_response(status: StatusCode, msg: String) -> axum::response::Response {
    (status, Json(json!({ "error": msg }))).into_response()
}
