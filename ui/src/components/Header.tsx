import {
  FileText,
  Globe,
  Hash,
  Kanban,
  MessageSquare,
  Pause,
  Play,
  Share2,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { Pool, RemoteSpace } from "../types";

export type PoolView = "chat" | "tasks" | "board" | "settings";

interface HeaderProps {
  pool: Pool;
  remoteSpace: RemoteSpace | null;
  view: PoolView;
  agentCount: number;
  openTaskCount: number;
  blockedTaskCount: number;
  filterHandle: string | null;
  onChangeView: (view: PoolView) => void;
  onClearFilter: () => void;
  onTogglePause: () => void;
  onResetHops: () => void;
  onOpenShare: () => void;
}

export function Header({
  pool,
  remoteSpace,
  view,
  agentCount,
  openTaskCount,
  blockedTaskCount,
  filterHandle,
  onChangeView,
  onClearFilter,
  onTogglePause,
  onResetHops,
  onOpenShare,
}: HeaderProps) {
  const isPaused = pool.status === "paused";
  const hitHopLimit = pool.hop_limit_enabled && pool.current_hops >= pool.max_auto_hops;
  const isRemote = remoteSpace !== null;

  const tabs = isRemote
    ? ([
        { id: "chat", label: "Chat", Icon: MessageSquare },
        { id: "tasks", label: "Tasks", Icon: Kanban },
        { id: "board", label: "Board", Icon: FileText },
      ] as const)
    : ([
        { id: "chat", label: "Chat", Icon: MessageSquare },
        { id: "tasks", label: "Tasks", Icon: Kanban },
        { id: "board", label: "Board", Icon: FileText },
        { id: "settings", label: "Settings", Icon: SlidersHorizontal },
      ] as const);

  return (
    <header className="shrink-0">
      <div
        data-tauri-drag-region
        className="flex h-[50px] items-center justify-between border-b border-[#EBEAE6] bg-white/95 px-6 backdrop-blur-sm"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex min-w-0 items-center gap-1.5">
            {isRemote ? (
              <Globe className="h-3.5 w-3.5 shrink-0 text-[#2E7D32]" strokeWidth={1.85} />
            ) : (
              <Hash className="h-3.5 w-3.5 shrink-0 text-[#A4A29E]" strokeWidth={1.85} />
            )}
            <h1 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-[#2F2E2B]">
              {pool.slug}
            </h1>
          </div>

          {isRemote ? (
            <span className="hidden rounded-full border border-[#D3E5D5] bg-[#F4F9F4] px-2 py-0.5 font-mono text-[11px] text-[#2E6B32] sm:inline-block">
              shared · @{remoteSpace.my_handle}
            </span>
          ) : (
            <span className="hidden rounded-full bg-[#F5F5F3] px-2 py-0.5 font-mono text-[11px] text-[#787774] tabular-nums sm:inline-block">
              {agentCount} {agentCount === 1 ? "agent" : "agents"}
            </span>
          )}

          {view === "chat" && filterHandle && (
            <button
              type="button"
              onClick={onClearFilter}
              className="flex cursor-pointer items-center gap-1 rounded-full border border-[#E6E5E1] bg-[#F7F7F5] px-2 py-0.5 font-mono text-[11px] text-[#37352F] transition-colors hover:bg-[#EFEFED]"
            >
              <span>@{filterHandle}</span>
              <X className="h-3 w-3 text-[#787774]" strokeWidth={2} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="flex items-center rounded-lg border border-[#EAE9E5] bg-[#F7F7F5] p-0.5 text-[12px]">
            {tabs.map(({ id, label, Icon }) => {
              const active = view === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChangeView(id)}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-all ${
                    active
                      ? "bg-white text-[#2F2E2B] shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.04]"
                      : "text-[#787774] hover:text-[#2F2E2B]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>{label}</span>
                  {id === "tasks" && openTaskCount > 0 && (
                    <span
                      className={`ml-0.5 inline-flex items-center gap-1 rounded-full px-1.5 py-0.2 font-mono text-[10px] tabular-nums ${
                        blockedTaskCount > 0
                          ? "bg-[#FDF0EF] text-[#B5433E]"
                          : "bg-[#EFEFED] text-[#5F5E5B]"
                      }`}
                    >
                      {openTaskCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {pool.hop_limit_enabled && (
            <span
              className="rounded-md bg-[#F7F7F5] px-2 py-1 font-mono text-[11px] text-[#787774] tabular-nums"
              title="Automated agent-to-agent hops since your last message"
            >
              {pool.current_hops}/{pool.max_auto_hops}
            </span>
          )}

          {!isRemote && (
            <>
              <button
                type="button"
                onClick={onOpenShare}
                className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium transition-all ${
                  pool.share_enabled
                    ? "border-[#D3E5D5] bg-[#F4F9F4] text-[#2E6B32] hover:bg-[#E9F4EA]"
                    : "border-[#E6E5E1] bg-white text-[#5F5E5B] shadow-[0_1px_2px_rgba(0,0,0,0.02)] hover:border-[#D3D1CB] hover:bg-[#FAFAF9] hover:text-[#2F2E2B]"
                }`}
              >
                <Share2 className="h-3 w-3" strokeWidth={1.85} />
                <span>{pool.share_enabled ? "Shared" : "Share"}</span>
              </button>

              <button
                type="button"
                onClick={onTogglePause}
                className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium transition-all ${
                  isPaused
                    ? "border-[#2F2E2B] bg-[#2F2E2B] text-white hover:bg-[#1F1E1C]"
                    : "border-[#E6E5E1] bg-white text-[#5F5E5B] shadow-[0_1px_2px_rgba(0,0,0,0.02)] hover:border-[#D3D1CB] hover:bg-[#FAFAF9] hover:text-[#2F2E2B]"
                }`}
              >
                {isPaused ? (
                  <Play className="h-3 w-3 fill-current" strokeWidth={1.75} />
                ) : (
                  <Pause className="h-3 w-3" strokeWidth={1.85} />
                )}
                <span>{isPaused ? "Resume" : "Pause"}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {isPaused && (
        <div className="flex items-center justify-between border-b border-[#EBEAE6] bg-[#FAFAF9] px-6 py-2">
          <div className="flex items-center gap-2 text-[12.5px] text-[#5F5E5B]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#D9730D]" />
            <span>
              {hitHopLimit
                ? `Auto-hop limit of ${pool.max_auto_hops} reached. Send a message, resume, or adjust it in Settings.`
                : "Space is paused. Automated agent-to-agent deliveries are suspended."}
            </span>
          </div>
          {!isRemote && (
            <button
              type="button"
              onClick={onResetHops}
              className="shrink-0 cursor-pointer rounded-md border border-[#E3E2DF] bg-white px-2.5 py-1 text-[12px] font-medium text-[#2F2E2B] shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:bg-[#F5F5F3]"
            >
              Resume now
            </button>
          )}
        </div>
      )}
    </header>
  );
}
