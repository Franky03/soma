use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pool {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub status: String,
    pub hop_limit_enabled: bool,
    pub max_auto_hops: i64,
    pub current_hops: i64,
    pub guidelines: String,
    pub board: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Member {
    pub id: i64,
    pub pool_id: i64,
    pub handle: String,
    pub kind: String,
    pub role: String,
    pub status: String,
    pub last_read_id: i64,
    pub session_ref: String,
    pub last_seen_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CodexSessionInfo {
    pub id: String,
    pub thread_name: String,
    pub cwd: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Message {
    pub id: i64,
    pub pool_id: i64,
    pub sender_handle: String,
    pub recipients: Vec<String>,
    pub intent: String,
    pub artifacts: Vec<String>,
    pub body: String,
    pub hop_count: i64,
    pub reply_to_id: Option<i64>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PoolEvent {
    MessageCreated {
        message: Message,
    },
    MemberUpdated {
        member: Member,
    },
    MemberRemoved {
        handle: String,
    },
    PoolUpdated {
        pool: Pool,
    },
    HopLimitReached {
        pool_slug: String,
        hop_count: i64,
        max_auto_hops: i64,
    },
    AgentStream {
        handle: String,
        phase: String,
        detail: String,
        text: String,
        done: bool,
    },
}

#[derive(Debug, Deserialize)]
pub struct CreatePoolRequest {
    pub slug: String,
    pub name: Option<String>,
    pub max_auto_hops: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct UpdatePoolRequest {
    pub name: Option<String>,
    pub status: Option<String>,
    pub hop_limit_enabled: Option<bool>,
    pub max_auto_hops: Option<i64>,
    pub reset_hops: Option<bool>,
    pub guidelines: Option<String>,
    pub board: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct JoinPoolRequest {
    pub handle: String,
    pub kind: Option<String>,
    pub role: Option<String>,
    pub session_ref: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PostMessageRequest {
    pub sender_handle: String,
    pub recipients: Option<Vec<String>>,
    pub intent: Option<String>,
    pub artifacts: Option<Vec<String>>,
    pub body: String,
    pub reply_to_id: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct MessagesQuery {
    pub after_id: Option<i64>,
    pub limit: Option<i64>,
    pub handle: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct WaitQuery {
    pub handle: String,
    pub timeout: Option<u64>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct WaitResponse {
    pub timeout: bool,
    pub paused: bool,
    pub hop_limit_reached: bool,
    pub guidelines: String,
    pub recent_context: Vec<Message>,
    pub messages: Vec<Message>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PoolDetailResponse {
    pub pool: Pool,
    pub members: Vec<Member>,
    pub messages: Vec<Message>,
}
