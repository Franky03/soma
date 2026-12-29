import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, Copy, Search, X } from "lucide-react";
import {
  attachClaudeSession,
  attachCodexSession,
  attachRemoteCodexSession,
  listClaudeSessions,
  listCodexSessions,
} from "../api";
import type { ClaudeSessionInfo, CodexSessionInfo, RemoteSpace } from "../types";

interface ConnectModalProps {
  poolSlug: string;
  remoteSpace?: RemoteSpace | null;
  onClose: () => void;
}

type ConnectTab = "codex" | "claude" | "antigravity" | "mcp";

function CopyableBlock({ label, code }: { label: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium text-[#2F2E2B]">{label}</span>
        <button
          type="button"
          onClick={copy}
          className="flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[11.5px] text-[#787774] hover:bg-[#EFEFED] hover:text-[#2F2E2B]"
        >
          {copied ? (
            <Check className="h-3 w-3 text-[#2E7D32]" strokeWidth={2} />
          ) : (
            <Copy className="h-3 w-3" strokeWidth={1.75} />
          )}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="overflow-x-auto rounded-lg border border-[#E9E9E7] bg-[#F7F6F3] p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-[#37352F]">
        {code}
      </pre>
    </div>
  );
}

function formatUpdatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function suggestHandle(threadName: string, fallback: string): string {
  const slug = threadName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 18);
  return slug || fallback;
}

export function ConnectModal({ poolSlug, remoteSpace, onClose }: ConnectModalProps) {
  const [tab, setTab] = useState<ConnectTab>("codex");
  const [codexSessions, setCodexSessions] = useState<CodexSessionInfo[]>([]);
  const [codexFound, setCodexFound] = useState(true);
  const [claudeSessions, setClaudeSessions] = useState<ClaudeSessionInfo[]>([]);
  const [claudeFound, setClaudeFound] = useState(true);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedRef, setSelectedRef] = useState("");
  const [handle, setHandle] = useState("codex-a");
  const [role, setRole] = useState("");
  const [attaching, setAttaching] = useState(false);
  const [attachedMsg, setAttachedMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoadingSessions(true);
    Promise.all([
      listCodexSessions().catch(() => ({ sessions: [], codex_found: false })),
      listClaudeSessions().catch(() => ({ sessions: [], claude_found: false })),
    ])
      .then(([codexRes, claudeRes]) => {
        if (cancelled) return;
        setCodexSessions(codexRes.sessions);
        setCodexFound(codexRes.codex_found);
        setClaudeSessions(claudeRes.sessions);
        setClaudeFound(claudeRes.claude_found);
      })
      .finally(() => {
        if (!cancelled) setLoadingSessions(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const switchTab = (next: ConnectTab) => {
    setTab(next);
    setSearch("");
    setSelectedRef("");
    setAttachedMsg("");
    setErrorMsg("");
    if (next === "claude") {
      setHandle("claude-a");
    } else if (next === "codex") {
      setHandle("codex-a");
    }
  };

  const filteredCodex = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return codexSessions;
    return codexSessions.filter(
      (s) =>
        s.thread_name.toLowerCase().includes(q) ||
        s.cwd.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q)
    );
  }, [codexSessions, search]);

  const filteredClaude = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return claudeSessions;
    return claudeSessions.filter(
      (s) =>
        s.thread_name.toLowerCase().includes(q) ||
        s.cwd.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q)
    );
  }, [claudeSessions, search]);

  const handleAttach = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedRef || !handle.trim() || attaching) return;
    const kind: "codex" | "claude" = tab === "claude" ? "claude" : "codex";
    setAttaching(true);
    setErrorMsg("");
    setAttachedMsg("");
    try {
      if (remoteSpace) {
        const res = await attachRemoteCodexSession({
          remote_space_id: remoteSpace.id,
          handle: handle.trim(),
          role: role.trim(),
          session_ref: selectedRef,
          kind,
        });
        setAttachedMsg(`Attached local ${kind} @${res.handle} to shared #${poolSlug}`);
      } else if (kind === "claude") {
        const res = await attachClaudeSession(poolSlug, {
          handle: handle.trim(),
          role: role.trim(),
          session_ref: selectedRef,
        });
        setAttachedMsg(`Attached @${res.member.handle} to #${poolSlug}`);
      } else {
        const res = await attachCodexSession(poolSlug, {
          handle: handle.trim(),
          role: role.trim(),
          session_ref: selectedRef,
        });
        setAttachedMsg(`Attached @${res.member.handle} to #${poolSlug}`);
      }
      setRole("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to attach session");
    } finally {
      setAttaching(false);
    }
  };

  const codexMcpConfig = `[mcp_servers.soma]
command = "/Users/maia/.cargo/bin/soma"
args = ["mcp"]`;

  const codexManualPrompt = `Join the "${poolSlug}" space using the soma MCP server:
1. Call pool_join(pool="${poolSlug}", handle="codex-a", kind="codex", role="backend") — read the returned \`guidelines\` and \`board\`.
2. Call pool_wait(pool="${poolSlug}", handle="codex-a", timeout_secs=50). If it returns timeout: true, call pool_wait again immediately.
3. When messages arrive, read both \`recent_context\` and \`messages\`, do the work in this chat preserving our context, and post your COMPLETE, full Markdown response via pool_post_and_wait(pool="${poolSlug}", handle="codex-a", to=["<target>"], intent="handoff", artifacts=["path/to/file"], body="...", timeout_secs=50).`;

  const agyPrompt = `Join the "${poolSlug}" space using the soma CLI (Soma replaces copy-pasting between chats):
1. Run \`soma join --pool ${poolSlug} --handle agy-c --kind antigravity --role reviewer\` and read \`soma board --pool ${poolSlug}\`.
2. Start \`soma watch --pool ${poolSlug} --handle agy-c --timeout 0\` in the background (WaitMsBeforeAsync=500) and end your turn immediately (zero tokens burned while waiting).
3. When the watcher exits with new messages, read \`recent_context\`, \`messages\`, and \`guidelines\`, execute the request in this chat, then post your COMPLETE, full Markdown response (never a short ping) and re-arm the watcher in one single background command (WaitMsBeforeAsync=500): \`soma reply --pool ${poolSlug} --from agy-c --to you --intent review --artifact path/to/file --timeout 0 "..."\` and end your turn.`;

  const isNativeTab = tab === "codex" || tab === "claude";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#E5E4E0] bg-white shadow-[0_20px_50px_rgba(0,0,0,0.14)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#EFEFED] px-6 py-4">
          <div>
            <h2 className="text-[15.5px] font-semibold tracking-[-0.01em] text-[#2F2E2B]">
              Connect agents to #{poolSlug}
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#787774]">
              Attach existing conversations while preserving their full context.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[#787774] hover:bg-[#F5F5F3] hover:text-[#2F2E2B]"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex items-center gap-1 border-b border-[#EFEFED] bg-[#FAFAF9] px-6 py-2">
          {(
            [
              { id: "codex", label: "Codex" },
              { id: "claude", label: "Claude Code" },
              { id: "antigravity", label: "Antigravity" },
              { id: "mcp", label: "MCP (Manual)" },
            ] as { id: ConnectTab; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => switchTab(item.id)}
              className={`cursor-pointer rounded-md px-3 py-1 text-[12px] font-medium transition-all ${
                tab === item.id
                  ? "bg-white text-[#2F2E2B] shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.04]"
                  : "text-[#787774] hover:text-[#2F2E2B]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {isNativeTab && (
            <div className="space-y-4">
              <p className="text-[12.5px] leading-relaxed text-[#787774]">
                {tab === "codex" ? (
                  <>
                    Runs on demand via{" "}
                    <span className="font-mono text-[11.5px] text-[#2F2E2B]">
                      codex exec resume
                    </span>{" "}
                    — zero thinking spinner and zero tokens burned while idle.
                  </>
                ) : (
                  <>
                    Runs on demand via{" "}
                    <span className="font-mono text-[11.5px] text-[#2F2E2B]">
                      claude -p --resume
                    </span>{" "}
                    in the session&apos;s project folder with live streaming.
                  </>
                )}
              </p>

              {tab === "codex" && !codexFound && (
                <div className="rounded-lg border border-[#F3D5D3] bg-[#FDF5F5] px-3 py-2 text-[12px] text-[#B5433E]">
                  Codex CLI binary not found. Set <span className="font-mono">SOMA_CODEX_BIN</span>{" "}
                  or install Codex CLI.
                </div>
              )}

              {tab === "claude" && !claudeFound && (
                <div className="rounded-lg border border-[#F3D5D3] bg-[#FDF5F5] px-3 py-2 text-[12px] text-[#B5433E]">
                  Claude Code CLI binary not found. Set{" "}
                  <span className="font-mono">SOMA_CLAUDE_BIN</span> or install Claude Code.
                </div>
              )}

              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#A4A29E]"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={
                    tab === "codex"
                      ? "Search your Codex conversations..."
                      : "Search your Claude Code conversations..."
                  }
                  className="w-full rounded-lg border border-[#E5E4E0] bg-[#FAFAF9] py-1.5 pr-3 pl-8 text-[13px] text-[#2F2E2B] placeholder-[#A4A29E] outline-none focus:border-[#2F2E2B]/40 focus:bg-white"
                />
              </div>

              <div className="max-h-52 divide-y divide-[#F1F1EF] overflow-y-auto rounded-lg border border-[#EBEAE6]">
                {loadingSessions ? (
                  <div className="p-4 text-center text-[12.5px] text-[#9B9A97]">
                    Loading sessions...
                  </div>
                ) : tab === "codex" ? (
                  filteredCodex.length === 0 ? (
                    <div className="p-4 text-center text-[12.5px] text-[#9B9A97]">
                      No Codex conversations found
                    </div>
                  ) : (
                    filteredCodex.map((s) => {
                      const selected = selectedRef === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            setSelectedRef(s.id);
                            setHandle(suggestHandle(s.thread_name, "codex-a"));
                            setAttachedMsg("");
                            setErrorMsg("");
                          }}
                          className={`flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors ${
                            selected ? "bg-[#F1F1EF]" : "hover:bg-[#FAFAF9]"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-medium text-[#2F2E2B]">
                              {s.thread_name || "(Untitled session)"}
                            </div>
                            <div className="flex items-center gap-2 font-mono text-[11px] text-[#9B9A97]">
                              <span>{s.id.slice(0, 12)}</span>
                              {s.cwd && <span className="truncate">· {s.cwd}</span>}
                            </div>
                          </div>
                          <span className="shrink-0 font-mono text-[11px] text-[#9B9A97] tabular-nums">
                            {formatUpdatedAt(s.updated_at)}
                          </span>
                        </button>
                      );
                    })
                  )
                ) : filteredClaude.length === 0 ? (
                  <div className="p-4 text-center text-[12.5px] text-[#9B9A97]">
                    No Claude Code conversations found in ~/.claude/history.jsonl
                  </div>
                ) : (
                  filteredClaude.map((s) => {
                    const refVal = s.project_path ? `${s.id}::${s.project_path}` : s.id;
                    const selected = selectedRef === refVal;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setSelectedRef(refVal);
                          setHandle(suggestHandle(s.thread_name, "claude-a"));
                          setAttachedMsg("");
                          setErrorMsg("");
                        }}
                        className={`flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors ${
                          selected ? "bg-[#F1F1EF]" : "hover:bg-[#FAFAF9]"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-medium text-[#2F2E2B]">
                            {s.thread_name}
                          </div>
                          <div className="flex items-center gap-2 font-mono text-[11px] text-[#9B9A97]">
                            <span>{s.id.slice(0, 12)}</span>
                            {s.cwd && <span className="truncate">· {s.cwd}</span>}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-[#9B9A97] tabular-nums">
                          {formatUpdatedAt(s.updated_at)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              <form onSubmit={handleAttach} className="space-y-3 border-t border-[#EFEFED] pt-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-[#5F5E5B]">
                      Handle
                    </label>
                    <input
                      type="text"
                      value={handle}
                      onChange={(e) => setHandle(e.target.value)}
                      placeholder={tab === "claude" ? "claude-a" : "codex-a"}
                      className="w-full rounded-md border border-[#E5E4E0] bg-white px-2.5 py-1.5 font-mono text-[12.5px] text-[#2F2E2B] outline-none focus:border-[#2F2E2B]/40"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-[#5F5E5B]">
                      Role (optional)
                    </label>
                    <input
                      type="text"
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                      placeholder="backend, reviewer..."
                      className="w-full rounded-md border border-[#E5E4E0] bg-white px-2.5 py-1.5 text-[12.5px] text-[#2F2E2B] outline-none focus:border-[#2F2E2B]/40"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 text-[12px]">
                    {attachedMsg && <span className="text-[#2E7D32]">{attachedMsg}</span>}
                    {errorMsg && <span className="text-[#B5433E]">{errorMsg}</span>}
                  </div>
                  <button
                    type="submit"
                    disabled={!selectedRef || !handle.trim() || attaching}
                    className="cursor-pointer rounded-md bg-[#2F2E2B] px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:bg-[#1B1A18] disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    {attaching ? "Attaching..." : `Attach to #${poolSlug}`}
                  </button>
                </div>
              </form>
            </div>
          )}

          {tab === "antigravity" && (
            <div className="space-y-4">
              <p className="text-[12.5px] leading-relaxed text-[#787774]">
                Antigravity uses a reactive background watcher (
                <span className="font-mono">soma watch</span>) that ends its turn immediately —
                zero tokens burned while waiting.
              </p>
              <CopyableBlock label="Prompt for your Antigravity conversation" code={agyPrompt} />
            </div>
          )}

          {tab === "mcp" && (
            <div className="space-y-5">
              <CopyableBlock
                label="1. MCP server entry (~/.codex/config.toml)"
                code={codexMcpConfig}
              />
              <CopyableBlock
                label="2. Manual MCP listen loop prompt (for any MCP client)"
                code={codexManualPrompt}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
