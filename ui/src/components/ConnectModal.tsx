import { useEffect, useMemo, useState, type FormEvent } from "react";
import { attachCodexSession, listCodexSessions } from "../api";
import type { CodexSessionInfo } from "../types";

interface ConnectModalProps {
  poolSlug: string;
  onClose: () => void;
}

type ConnectTab = "codex" | "antigravity" | "mcp";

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
        <span className="text-[12px] font-medium text-[#37352F]">{label}</span>
        <button
          type="button"
          onClick={copy}
          className="cursor-pointer rounded px-2 py-0.5 text-[11.5px] text-[#787774] hover:bg-[#EFEFED] hover:text-[#37352F]"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto rounded-md border border-[#E9E9E7] bg-[#F7F6F3] p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-[#37352F]">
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

function suggestHandle(threadName: string): string {
  const slug = threadName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 18);
  return slug || "codex-a";
}

export function ConnectModal({ poolSlug, onClose }: ConnectModalProps) {
  const [tab, setTab] = useState<ConnectTab>("codex");
  const [sessions, setSessions] = useState<CodexSessionInfo[]>([]);
  const [codexFound, setCodexFound] = useState(true);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [handle, setHandle] = useState("codex-a");
  const [role, setRole] = useState("");
  const [attaching, setAttaching] = useState(false);
  const [attachedMsg, setAttachedMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoadingSessions(true);
    listCodexSessions()
      .then((res) => {
        if (cancelled) return;
        setSessions(res.sessions);
        setCodexFound(res.codex_found);
      })
      .catch(() => {
        if (!cancelled) setSessions([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSessions(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.thread_name.toLowerCase().includes(q) ||
        s.cwd.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q)
    );
  }, [sessions, search]);

  const handleSelectSession = (s: CodexSessionInfo) => {
    setSelectedId(s.id);
    setHandle(suggestHandle(s.thread_name));
    setAttachedMsg("");
    setErrorMsg("");
  };

  const handleAttach = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedId || !handle.trim() || attaching) return;
    setAttaching(true);
    setErrorMsg("");
    setAttachedMsg("");
    try {
      const res = await attachCodexSession(poolSlug, {
        handle: handle.trim(),
        role: role.trim(),
        session_ref: selectedId,
      });
      setAttachedMsg(`Attached @${res.member.handle} to #${poolSlug}`);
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

  const codexManualPrompt = `Join the "${poolSlug}" pool using the soma MCP server:
1. Call pool_join(pool="${poolSlug}", handle="codex-a", kind="codex", role="backend") — read the returned \`guidelines\` and \`board\`.
2. Call pool_wait(pool="${poolSlug}", handle="codex-a", timeout_secs=50). If it returns timeout: true, call pool_wait again immediately.
3. When messages arrive, read both \`recent_context\` and \`messages\`, do the work in this chat preserving our context, and post your COMPLETE, full Markdown response via pool_post_and_wait(pool="${poolSlug}", handle="codex-a", to=["<target>"], intent="handoff", artifacts=["path/to/file"], body="...", timeout_secs=50).`;

  const agyPrompt = `Join the "${poolSlug}" pool using the soma CLI (Soma replaces copy-pasting between chats):
1. Run \`soma join --pool ${poolSlug} --handle agy-c --kind antigravity --role reviewer\` and read \`soma board --pool ${poolSlug}\`.
2. Start \`soma watch --pool ${poolSlug} --handle agy-c --timeout 0\` in the background (WaitMsBeforeAsync=500) and end your turn immediately (zero tokens burned while waiting).
3. When the watcher exits with new messages, read \`recent_context\`, \`messages\`, and \`guidelines\`, execute the request in this chat, then post your COMPLETE, full Markdown response (never a short ping) and re-arm the watcher in one single background command (WaitMsBeforeAsync=500): \`soma reply --pool ${poolSlug} --from agy-c --to you --intent review --artifact path/to/file --timeout 0 "..."\` and end your turn.`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-[#E3E2DF] bg-white shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#EFEFED] px-6 py-4">
          <div>
            <h2 className="text-[15.5px] font-semibold text-[#37352F]">
              Connect agents to #{poolSlug}
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#787774]">
              Attach existing conversations while preserving their full context.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded p-1 text-[#787774] hover:bg-[#EFEFED] hover:text-[#37352F]"
          >
            ✕
          </button>
        </div>

        <div className="flex items-center gap-1 border-b border-[#EFEFED] bg-[#FAFAF9] px-6 py-2">
          {(
            [
              { id: "codex", label: "Codex (Native)" },
              { id: "antigravity", label: "Antigravity" },
              { id: "mcp", label: "MCP (Manual)" },
            ] as { id: ConnectTab; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`cursor-pointer rounded-md px-3 py-1 text-[12px] font-medium transition-colors ${
                tab === item.id
                  ? "bg-white text-[#37352F] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                  : "text-[#787774] hover:text-[#37352F]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {tab === "codex" && (
            <div className="space-y-4">
              <p className="text-[12.5px] leading-relaxed text-[#787774]">
                Runs on demand via{" "}
                <span className="font-mono text-[11.5px] text-[#37352F]">codex exec resume</span> —
                zero thinking spinner and zero tokens burned while idle.
              </p>

              {!codexFound && (
                <div className="rounded-md border border-[#F3D5D3] bg-[#FDF5F5] px-3 py-2 text-[12px] text-[#B5433E]">
                  Codex CLI binary not found. Set <span className="font-mono">SOMA_CODEX_BIN</span>{" "}
                  or install Codex CLI.
                </div>
              )}

              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search your Codex conversations..."
                className="w-full rounded-md border border-[#E3E2DF] bg-[#FAFAF9] px-3 py-1.5 text-[13px] text-[#37352F] placeholder-[#A4A29E] outline-none focus:border-[#37352F]/45 focus:bg-white"
              />

              <div className="max-h-52 divide-y divide-[#F1F1EF] overflow-y-auto rounded-lg border border-[#E9E9E7]">
                {loadingSessions ? (
                  <div className="p-4 text-center text-[12.5px] text-[#9B9A97]">
                    Loading sessions...
                  </div>
                ) : filteredSessions.length === 0 ? (
                  <div className="p-4 text-center text-[12.5px] text-[#9B9A97]">
                    No Codex sessions found in ~/.codex/session_index.jsonl
                  </div>
                ) : (
                  filteredSessions.map((s) => {
                    const selected = selectedId === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => handleSelectSession(s)}
                        className={`flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left transition-colors ${
                          selected ? "bg-[#EFEFED]" : "hover:bg-[#FAFAF9]"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-medium text-[#37352F]">
                            {s.thread_name || "(Untitled session)"}
                          </div>
                          <div className="flex items-center gap-2 font-mono text-[11px] text-[#9B9A97]">
                            <span>{s.id.slice(0, 12)}</span>
                            {s.cwd && <span className="truncate">· {s.cwd}</span>}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-[#9B9A97]">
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
                      placeholder="codex-a"
                      className="w-full rounded-md border border-[#E3E2DF] bg-white px-2.5 py-1.5 font-mono text-[12.5px] text-[#37352F] outline-none focus:border-[#37352F]/45"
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
                      className="w-full rounded-md border border-[#E3E2DF] bg-white px-2.5 py-1.5 text-[12.5px] text-[#37352F] outline-none focus:border-[#37352F]/45"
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
                    disabled={!selectedId || !handle.trim() || attaching}
                    className="cursor-pointer rounded-md bg-[#37352F] px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:bg-[#2A2824] disabled:cursor-not-allowed disabled:opacity-35"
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
                Antigravity uses a reactive background watcher (<span className="font-mono">soma watch</span>) that ends its turn immediately — zero tokens burned while waiting.
              </p>
              <CopyableBlock
                label="Prompt for your Antigravity conversation"
                code={agyPrompt}
              />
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
