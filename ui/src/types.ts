export interface Pool {
  id: number;
  slug: string;
  name: string;
  status: "active" | "paused";
  hop_limit_enabled: boolean;
  max_auto_hops: number;
  current_hops: number;
  guidelines: string;
  board: string;
  share_enabled: boolean;
  guest_can_edit_board: boolean;
  invite_token: string;
  created_at: string;
}

export interface Member {
  id: number;
  pool_id: number;
  handle: string;
  kind: string;
  role: string;
  status: "offline" | "listening" | "working";
  last_read_id: number;
  session_ref: string;
  owner_id: string;
  last_seen_at: string;
}

export interface RemoteSpace {
  id: number;
  server_url: string;
  space_slug: string;
  invite_token: string;
  my_handle: string;
  created_at: string;
}

export interface ShareSpaceInfo {
  share_enabled: boolean;
  guest_can_edit_board: boolean;
  invite_token: string;
  tunnel_url: string | null;
  cloudflared_available: boolean;
  invite_link: string | null;
}

export interface CodexSessionInfo {
  id: string;
  thread_name: string;
  cwd: string;
  updated_at: string;
}

export interface ClaudeSessionInfo {
  id: string;
  thread_name: string;
  cwd: string;
  project_path: string;
  updated_at: string;
}

export interface Message {
  id: number;
  pool_id: number;
  sender_handle: string;
  recipients: string[];
  intent: string;
  artifacts: string[];
  body: string;
  hop_count: number;
  reply_to_id: number | null;
  created_at: string;
}

export interface AgentStreamState {
  handle: string;
  phase: string;
  detail: string;
  text: string;
  startedAt: number;
}

export type TaskStatus = "todo" | "in_progress" | "blocked" | "done";
export type TaskPriority = "low" | "medium" | "high" | "urgent";

export interface Task {
  id: number;
  pool_id: number;
  code: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee_handle: string;
  creator_handle: string;
  blocked_reason: string;
  blocked_by: string[];
  created_at: string;
  updated_at: string;
}

export type PoolEvent =
  | { type: "message_created"; message: Message }
  | { type: "member_updated"; member: Member }
  | { type: "member_removed"; handle: string }
  | { type: "pool_updated"; pool: Pool }
  | { type: "task_created"; task: Task }
  | { type: "task_updated"; task: Task }
  | { type: "task_deleted"; code: string }
  | {
      type: "hop_limit_reached";
      pool_slug: string;
      hop_count: number;
      max_auto_hops: number;
    }
  | {
      type: "agent_stream";
      handle: string;
      phase: string;
      detail: string;
      text: string;
      done: boolean;
    };

export interface PoolDetail {
  pool: Pool;
  members: Member[];
  messages: Message[];
  tasks: Task[];
}
