import type { CodexSessionInfo, Member, Message, Pool, PoolDetail, PoolEvent } from "./types";

const isTauri =
  typeof window !== "undefined" &&
  ("__TAURI_INTERNALS__" in window ||
    window.location.protocol === "tauri:" ||
    window.location.hostname === "tauri.localhost");

const API_BASE = isTauri ? "http://127.0.0.1:7777" : "";

export function isDesktopApp(): boolean {
  return isTauri;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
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

export async function getPoolDetail(slug: string): Promise<PoolDetail> {
  return request<PoolDetail>(`/api/pools/${encodeURIComponent(slug)}`);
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
  }
): Promise<Pool> {
  const data = await request<{ pool: Pool }>(`/api/pools/${encodeURIComponent(slug)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
  return data.pool;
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

export async function removeMember(slug: string, handle: string): Promise<void> {
  await request<{ removed: boolean }>(
    `/api/pools/${encodeURIComponent(slug)}/members/${encodeURIComponent(handle)}`,
    { method: "DELETE" }
  );
}

export async function postMessage(
  slug: string,
  body: string,
  recipients?: string[]
): Promise<{ message: Message; pool: Pool }> {
  return request<{ message: Message; pool: Pool }>(
    `/api/pools/${encodeURIComponent(slug)}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        sender_handle: "you",
        recipients: recipients && recipients.length > 0 ? recipients : undefined,
        body,
      }),
    }
  );
}

export function subscribePoolEvents(
  slug: string,
  onEvent: (event: PoolEvent) => void
): () => void {
  const es = new EventSource(`${API_BASE}/api/pools/${encodeURIComponent(slug)}/events`);
  es.onmessage = (ev) => {
    try {
      const parsed = JSON.parse(ev.data) as PoolEvent;
      onEvent(parsed);
    } catch {
      // ignore malformed keepalive
    }
  };
  return () => es.close();
}
