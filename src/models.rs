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
    pub share_enabled: bool,
    pub guest_can_edit_board: bool,
    pub invite_token: String,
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
    pub owner_id: String,
    pub last_seen_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteSpace {
    pub id: i64,
    pub server_url: String,
    pub space_slug: String,
    pub invite_token: String,
    pub my_handle: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CodexSessionInfo {
    pub id: String,
    pub thread_name: String,
    pub cwd: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClaudeSessionInfo {
    pub id: String,
    pub thread_name: String,
    pub cwd: String,
    pub project_path: String,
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
pub struct Task {
    pub id: i64,
    pub pool_id: i64,
    pub code: String,
    pub title: String,
    pub description: String,
    pub status: String,
    pub priority: String,
    pub assignee_handle: String,
    pub creator_handle: String,
    pub blocked_reason: String,
    pub blocked_by: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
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
    TaskCreated {
        task: Task,
    },
    TaskUpdated {
        task: Task,
    },
    TaskDeleted {
        code: String,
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
    pub owner_id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ShareSpaceRequest {
    pub enabled: bool,
    pub rotate_token: Option<bool>,
    pub guest_can_edit_board: Option<bool>,
    pub use_tunnel: Option<bool>,
    pub custom_url: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ShareSpaceResponse {
    pub share_enabled: bool,
    pub guest_can_edit_board: bool,
    pub invite_token: String,
    pub tunnel_url: Option<String>,
    pub cloudflared_available: bool,
    pub invite_link: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PublishStreamRequest {
    pub handle: String,
    pub phase: String,
    pub detail: String,
    pub text: String,
    pub done: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreateRemoteSpaceRequest {
    pub server_url: String,
    pub space_slug: String,
    pub invite_token: String,
    pub my_handle: String,
}

#[derive(Debug, Deserialize)]
pub struct AttachRemoteCodexRequest {
    pub remote_space_id: i64,
    pub handle: String,
    pub role: Option<String>,
    pub session_ref: String,
    pub kind: Option<String>,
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
    pub token: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct WaitQuery {
    pub handle: String,
    pub timeout: Option<u64>,
    pub token: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct TokenQuery {
    pub token: Option<String>,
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

#[derive(Debug, Deserialize)]
pub struct CreateTaskRequest {
    pub title: String,
    pub description: Option<String>,
    pub assignee_handle: String,
    pub creator_handle: String,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub blocked_reason: Option<String>,
    pub blocked_by: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateTaskRequest {
    pub actor_handle: Option<String>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub assignee_handle: Option<String>,
    pub blocked_reason: Option<String>,
    pub blocked_by: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
pub struct TaskListQuery {
    pub assignee: Option<String>,
    pub status: Option<String>,
    pub token: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PoolDetailResponse {
    pub pool: Pool,
    pub members: Vec<Member>,
    pub messages: Vec<Message>,
    pub tasks: Vec<Task>,
}
