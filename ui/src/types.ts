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
  last_seen_at: string;
}

export interface CodexSessionInfo {
  id: string;
  thread_name: string;
  cwd: string;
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

export type PoolEvent =
  | { type: "message_created"; message: Message }
  | { type: "member_updated"; member: Member }
  | { type: "member_removed"; handle: string }
  | { type: "pool_updated"; pool: Pool }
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
}
