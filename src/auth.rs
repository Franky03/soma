use axum::http::{HeaderMap, StatusCode};

use crate::server::AppState;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CallerAccess {
    LocalOwner,
    RemoteGuest { owner_id: String },
}

pub fn extract_bearer_token(headers: &HeaderMap, query_token: Option<&str>) -> Option<String> {
    if let Some(val) = headers.get("authorization").and_then(|v| v.to_str().ok()) {
        let trimmed = val.trim();
        if let Some(rest) = trimmed.strip_prefix("Bearer ").or_else(|| trimmed.strip_prefix("bearer ")) {
            let tok = rest.trim();
            if !tok.is_empty() {
                return Some(tok.to_string());
            }
        }
    }
    if let Some(q) = query_token {
        let tok = q.trim();
        if !tok.is_empty() {
            return Some(tok.to_string());
        }
    }
    None
}

pub fn is_remote_request(headers: &HeaderMap, query_token: Option<&str>) -> bool {
    if extract_bearer_token(headers, query_token).is_some() {
        return true;
    }
    if headers.contains_key("cf-connecting-ip")
        || headers.contains_key("x-forwarded-for")
        || headers.contains_key("x-forwarded-host")
        || headers.contains_key("forwarded")
    {
        return true;
    }
    if let Some(host) = headers.get("host").and_then(|v| v.to_str().ok()) {
        let h = host.split(':').next().unwrap_or("").to_lowercase();
        if !h.is_empty() && h != "127.0.0.1" && h != "localhost" && h != "[::1]" {
            return true;
        }
    }
    false
}

pub fn require_local_owner(headers: &HeaderMap) -> Result<(), (StatusCode, String)> {
    if is_remote_request(headers, None) {
        return Err((
            StatusCode::FORBIDDEN,
            "this endpoint is only accessible locally".to_string(),
        ));
    }
    Ok(())
}

pub fn authorize_space_access(
    state: &AppState,
    headers: &HeaderMap,
    query_token: Option<&str>,
    slug: &str,
) -> Result<CallerAccess, (StatusCode, String)> {
    if !is_remote_request(headers, query_token) {
        return Ok(CallerAccess::LocalOwner);
    }

    let Some(token) = extract_bearer_token(headers, query_token) else {
        return Err((
            StatusCode::FORBIDDEN,
            "missing invite token for remote access".to_string(),
        ));
    };

    match state.db.verify_share_token(slug, &token) {
        Ok(true) => {
            let guest_owner = headers
                .get("x-soma-guest")
                .and_then(|v| v.to_str().ok())
                .map(|s| format!("guest:{}", s.trim().to_lowercase()))
                .filter(|s| s.len() > 6)
                .unwrap_or_else(|| "guest".to_string());
            Ok(CallerAccess::RemoteGuest {
                owner_id: guest_owner,
            })
        }
        Ok(false) => Err((
            StatusCode::FORBIDDEN,
            "invalid or revoked invite token for this space".to_string(),
        )),
        Err(e) => Err((StatusCode::INTERNAL_SERVER_ERROR, e.to_string())),
    }
}
