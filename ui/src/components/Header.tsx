import type { Pool } from "../types";

export type PoolView = "chat" | "board" | "settings";

interface HeaderProps {
  pool: Pool;
  view: PoolView;
  filterHandle: string | null;
  onChangeView: (view: PoolView) => void;
  onClearFilter: () => void;
  onTogglePause: () => void;
  onResetHops: () => void;
}

export function Header({
  pool,
  view,
  filterHandle,
  onChangeView,
  onClearFilter,
  onTogglePause,
  onResetHops,
}: HeaderProps) {
  const isPaused = pool.status === "paused";
  const hitHopLimit = pool.hop_limit_enabled && pool.current_hops >= pool.max_auto_hops;

  return (
    <header className="shrink-0">
      <div
        data-tauri-drag-region
        className="flex h-12 items-center justify-between border-b border-[#E9E9E7] bg-white px-6"
      >
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate text-[14.5px] font-medium text-[#37352F]">
            <span className="mr-1 text-[#9B9A97]">#</span>
            {pool.slug}
          </h1>
          {view === "chat" && filterHandle && (
            <button
              type="button"
              onClick={onClearFilter}
              className="flex cursor-pointer items-center gap-1 rounded bg-[#F1F1EF] px-2 py-0.5 font-mono text-[11.5px] text-[#37352F] hover:bg-[#E5E5E2]"
            >
              <span>@{filterHandle}</span>
              <span className="text-[#9B9A97]">×</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="flex items-center rounded-md border border-[#E9E9E7] bg-[#F7F7F5] p-0.5 text-[12px]">
            {(["chat", "board", "settings"] as PoolView[]).map((tab) => {
              const active = view === tab;
              const label =
                tab === "chat" ? "Chat" : tab === "board" ? "Board" : "Settings";
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => onChangeView(tab)}
                  className={`cursor-pointer rounded px-2.5 py-0.5 font-medium transition-colors ${
                    active
                      ? "bg-white text-[#37352F] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                      : "text-[#787774] hover:text-[#37352F]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {pool.hop_limit_enabled && (
            <span
              className="font-mono text-[11.5px] text-[#9B9A97]"
              title="Automated agent-to-agent hops since your last message"
            >
              hops {pool.current_hops}/{pool.max_auto_hops}
            </span>
          )}

          <button
            type="button"
            onClick={onTogglePause}
            className={`cursor-pointer rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors ${
              isPaused
                ? "border-[#37352F] bg-[#37352F] text-white hover:bg-[#2F2D28]"
                : "border-[#E3E2DF] bg-white text-[#5F5E5B] hover:bg-[#F7F7F5] hover:text-[#37352F]"
            }`}
          >
            {isPaused ? "Resume" : "Pause"}
          </button>
        </div>
      </div>

      {isPaused && (
        <div className="flex items-center justify-between border-b border-[#E9E9E7] bg-[#FAFAF9] px-6 py-2">
          <div className="flex items-center gap-2 text-[12.5px] text-[#5F5E5B]">
            <span className="h-2 w-2 rounded-full bg-[#D9730D]" />
            <span>
              {hitHopLimit
                ? `Auto-hop limit of ${pool.max_auto_hops} reached. Send a message, resume, or adjust the limit in Settings.`
                : "Pool is paused. Automated agent-to-agent deliveries are suspended."}
            </span>
          </div>
          <button
            type="button"
            onClick={onResetHops}
            className="cursor-pointer rounded border border-[#E3E2DF] bg-white px-2.5 py-0.5 text-[12px] font-medium text-[#37352F] hover:bg-[#EFEFED]"
          >
            Resume now
          </button>
        </div>
      )}
    </header>
  );
}
