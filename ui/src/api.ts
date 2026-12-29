import type {
  ClaudeSessionInfo,
  CodexSessionInfo,
  Member,
  Message,
  Pool,
  PoolDetail,
  PoolEvent,
  RemoteSpace,
  ShareSpaceInfo,
  Task,
  TaskPriority,
  TaskStatus,
} from "./types";

const isTauri =
  typeof window !== "undefined" &&
  ("__TAURI_INTERNALS__" in window ||
    window.location.protocol === "tauri:" ||
    window.location.hostname === "tauri.localhost");

const LOCAL_BASE = isTauri ? "http://127.0.0.1:7777" : "";

export function isDesktopApp(): boolean {
  return isTauri;
}

export function isMacDesktop(): boolean {
  if (!isTauri || typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
}

async function request<T>(
  path: string,
  init?: RequestInit,
  remote?: RemoteSpace | null
): Promise<T> {
  const base = remote ? remote.server_url.replace(/\/+$/, "") : LOCAL_BASE;
  const authHeaders: Record<string, string> = remote
    ? {
        Authorization: `Bearer ${remote.invite_token}`,
        "X-Soma-Guest": remote.my_handle,
      }
    : {};
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...authHeaders,
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export async function listPools(): Promise<Pool[]> {
  const data = await request<{ pools: Pool[] }>("/api/pools");
  return data.pools;
}

export async function createPool(slug: string, name?: string): Promise<Pool> {
  const data = await request<{ pool: Pool }>("/api/pools", {
    method: "POST",
    body: JSON.stringify({ slug, name }),
  });
  return data.pool;
}

export async function deletePool(slug: string): Promise<void> {
  await request<{ deleted: boolean }>(`/api/pools/${encodeURIComponent(slug)}`, {
    method: "DELETE",
  });
}

export async function getPoolDetail(
  slug: string,
  remote?: RemoteSpace | null
): Promise<PoolDetail> {
  return request<PoolDetail>(`/api/pools/${encodeURIComponent(slug)}`, undefined, remote);
}

export async function updatePool(
  slug: string,
  patch: {
    status?: "active" | "paused";
    hop_limit_enabled?: boolean;
    reset_hops?: boolean;
    max_auto_hops?: number;
    guidelines?: string;
    board?: string;
  },
  remote?: RemoteSpace | null
): Promise<Pool> {
  const data = await request<{ pool: Pool }>(
    `/api/pools/${encodeURIComponent(slug)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
    remote
  );
  return data.pool;
}

export async function getShareInfo(slug: string): Promise<ShareSpaceInfo> {
  return request<ShareSpaceInfo>(`/api/pools/${encodeURIComponent(slug)}/share`);
}

export async function configureShare(
  slug: string,
  payload: {
    enabled: boolean;
    rotate_token?: boolean;
    guest_can_edit_board?: boolean;
    use_tunnel?: boolean;
    custom_url?: string;
  }
): Promise<ShareSpaceInfo> {
  return request<ShareSpaceInfo>(`/api/pools/${encodeURIComponent(slug)}/share`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function listRemoteSpaces(): Promise<RemoteSpace[]> {
  const data = await request<{ spaces: RemoteSpace[] }>("/api/remote-spaces");
  return data.spaces;
}

export async function createRemoteSpace(payload: {
  server_url: string;
  space_slug: string;
  invite_token: string;
  my_handle: string;
}): Promise<RemoteSpace> {
  const data = await request<{ space: RemoteSpace }>("/api/remote-spaces", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.space;
}

export async function deleteRemoteSpace(id: number): Promise<void> {
  await request<{ deleted: boolean }>(`/api/remote-spaces/${id}`, {
    method: "DELETE",
  });
}

export async function updateTask(
  slug: string,
  code: string,
  patch: {
    actor_handle?: string;
    title?: string;
    description?: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    assignee_handle?: string;
    blocked_reason?: string;
    blocked_by?: string[];
  },
  remote?: RemoteSpace | null
): Promise<{ task: Task; unblocked: Task[] }> {
  return request<{ task: Task; unblocked: Task[] }>(
    `/api/pools/${encodeURIComponent(slug)}/tasks/${encodeURIComponent(code)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
    remote
  );
}

export async function deleteTask(
  slug: string,
  code: string,
  remote?: RemoteSpace | null
): Promise<void> {
  await request<{ deleted: boolean }>(
    `/api/pools/${encodeURIComponent(slug)}/tasks/${encodeURIComponent(code)}`,
    {
      method: "DELETE",
    },
    remote
  );
}

export async function dispatchTask(
  slug: string,
  code: string,
  remote?: RemoteSpace | null
): Promise<Task> {
  const data = await request<{ task: Task }>(
    `/api/pools/${encodeURIComponent(slug)}/tasks/${encodeURIComponent(code)}/dispatch`,
    {
      method: "POST",
    },
    remote
  );
  return data.task;
}

export async function joinSpaceAsHuman(remote: RemoteSpace): Promise<void> {
  await request(
    `/api/pools/${encodeURIComponent(remote.space_slug)}/join`,
    {
      method: "POST",
      body: JSON.stringify({
        handle: remote.my_handle,
        kind: "human",
        role: "guest",
      }),
    },
    remote
  );
}

export async function listCodexSessions(): Promise<{
  sessions: CodexSessionInfo[];
  codex_found: boolean;
}> {
  return request<{ sessions: CodexSessionInfo[]; codex_found: boolean }>("/api/codex/sessions");
}

export async function attachCodexSession(
  slug: string,
  payload: { handle: string; role: string; session_ref: string }
): Promise<{ member: Member; members: Member[] }> {
  return request<{ member: Member; members: Member[] }>(
    `/api/pools/${encodeURIComponent(slug)}/join`,
    {
      method: "POST",
      body: JSON.stringify({
        handle: payload.handle,
        kind: "codex",
        role: payload.role,
        session_ref: payload.session_ref,
      }),
    }
  );
}

export async function listClaudeSessions(): Promise<{
  sessions: ClaudeSessionInfo[];
  claude_found: boolean;
}> {
  return request<{ sessions: ClaudeSessionInfo[]; claude_found: boolean }>("/api/claude/sessions");
}

export async function attachClaudeSession(
  slug: string,
  payload: { handle: string; role: string; session_ref: string }
): Promise<{ member: Member; members: Member[] }> {
  return request<{ member: Member; members: Member[] }>(
    `/api/pools/${encodeURIComponent(slug)}/join`,
    {
      method: "POST",
      body: JSON.stringify({
        handle: payload.handle,
        kind: "claude",
        role: payload.role,
        session_ref: payload.session_ref,
      }),
    }
  );
}

export async function attachRemoteCodexSession(payload: {
  remote_space_id: number;
  handle: string;
  role: string;
  session_ref: string;
  kind?: "codex" | "claude";
}): Promise<{ attached: boolean; handle: string }> {
  return request<{ attached: boolean; handle: string }>("/api/remote-spaces/attach-codex", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function removeMember(
  slug: string,
  handle: string,
  remote?: RemoteSpace | null
): Promise<void> {
  await request<{ removed: boolean }>(
    `/api/pools/${encodeURIComponent(slug)}/members/${encodeURIComponent(handle)}`,
    { method: "DELETE" },
    remote
  );
}

export async function postMessage(
  slug: string,
  body: string,
  senderHandle = "you",
  recipients?: string[],
  remote?: RemoteSpace | null
): Promise<{ message: Message; pool: Pool }> {
  return request<{ message: Message; pool: Pool }>(
    `/api/pools/${encodeURIComponent(slug)}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        sender_handle: senderHandle,
        recipients: recipients && recipients.length > 0 ? recipients : undefined,
        body,
      }),
    },
    remote
  );
}

export function subscribePoolEvents(
  slug: string,
  onEvent: (event: PoolEvent) => void,
  remote?: RemoteSpace | null
): () => void {
  const base = remote ? remote.server_url.replace(/\/+$/, "") : LOCAL_BASE;
  const query = remote ? `?token=${encodeURIComponent(remote.invite_token)}` : "";
  const es = new EventSource(`${base}/api/pools/${encodeURIComponent(slug)}/events${query}`);
  es.onmessage = (ev) => {
    try {
      const parsed = JSON.parse(ev.data) as PoolEvent;
      onEvent(parsed);
    } catch {
      // ignore keepalive
    }
  };
  return () => es.close();
}
