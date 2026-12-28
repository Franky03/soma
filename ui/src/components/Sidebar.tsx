import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { isDesktopApp } from "../api";
import type { Member, Pool } from "../types";
import { AgentAvatar } from "./AgentAvatar";

interface SidebarProps {
  pools: Pool[];
  activeSlug: string;
  members: Member[];
  filterHandle: string | null;
  onSelectPool: (slug: string) => void;
  onCreatePool: (slug: string, name?: string) => Promise<void>;
  onDeletePool: (slug: string) => Promise<void>;
  onMentionMember: (handle: string) => void;
  onToggleFilter: (handle: string) => void;
  onRemoveMember: (handle: string) => Promise<void>;
  onOpenConnect: () => void;
}

interface MemberMenuState {
  kind: "member";
  x: number;
  y: number;
  member: Member;
}

interface PoolMenuState {
  kind: "pool";
  x: number;
  y: number;
  pool: Pool;
}

type ContextMenuState = MemberMenuState | PoolMenuState;

function statusDotClass(status: Member["status"]): string {
  switch (status) {
    case "listening":
      return "bg-[#2E7D32]";
    case "working":
      return "bg-[#D9730D] animate-pulse";
    default:
      return "bg-[#C4C3BF]";
  }
}

function statusTitle(status: Member["status"]): string {
  switch (status) {
    case "listening":
      return "Listening";
    case "working":
      return "Working";
    default:
      return "Offline";
  }
}

export function Sidebar({
  pools,
  activeSlug,
  members,
  filterHandle,
  onSelectPool,
  onCreatePool,
  onDeletePool,
  onMentionMember,
  onToggleFilter,
  onRemoveMember,
  onOpenConnect,
}: SidebarProps) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  const handleMemberContextMenu = (e: MouseEvent, member: Member) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ kind: "member", x: e.clientX, y: e.clientY, member });
  };

  const handlePoolContextMenu = (e: MouseEvent, pool: Pool) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ kind: "pool", x: e.clientX, y: e.clientY, pool });
  };

  const agents = members.filter((m) => m.kind !== "human" && m.handle !== "you");

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onCreatePool(trimmed, trimmed);
      setNewName("");
      setCreating(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-[#E9E9E7] bg-[#F7F7F5] select-none">
      {isDesktopApp() && <div data-tauri-drag-region className="h-7 w-full shrink-0" />}
      <div
        data-tauri-drag-region
        className="flex h-11 items-center justify-between px-4"
      >
        <div className="flex items-center gap-2">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 512 512"
            className="h-4 w-4 shrink-0"
            role="img"
            aria-label="Soma"
          >
            <g fill="#111111">
              <path d="M196 70H316V190L256 250L196 190Z" />
              <path d="M442 196V316H322L262 256L322 196Z" />
              <path d="M316 442H196V322L256 262L316 322Z" />
              <path d="M70 316V196H190L250 256L190 316Z" />
            </g>
          </svg>
          <span className="text-[14px] font-semibold tracking-tight text-[#37352F]">soma</span>
        </div>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          title="New pool"
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[16px] leading-none text-[#787774] transition-colors hover:bg-[#EFEFED] hover:text-[#37352F]"
        >
          +
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2">
        <div className="mb-1.5 px-2 text-[11px] font-medium tracking-wider text-[#9B9A97] uppercase">
          Pools
        </div>

        {creating && (
          <form onSubmit={handleSubmit} className="mb-2 px-1">
            <input
              autoFocus
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setCreating(false);
                  setNewName("");
                }
              }}
              placeholder="pool-name"
              className="w-full rounded border border-[#D3D1CB] bg-white px-2 py-1 text-[13px] text-[#37352F] outline-none focus:border-[#37352F]/50"
            />
          </form>
        )}

        <div className="space-y-0.5">
          {pools.map((p) => {
            const active = p.slug === activeSlug;
            return (
              <button
                key={p.slug}
                type="button"
                onClick={() => onSelectPool(p.slug)}
                onContextMenu={(e) => handlePoolContextMenu(e, p)}
                className={`flex w-full cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-left text-[13.5px] transition-colors ${
                  active
                    ? "bg-[#EFEFED] font-medium text-[#37352F]"
                    : "text-[#5F5E5B] hover:bg-[#EFEFED]/70 hover:text-[#37352F]"
                }`}
              >
                <span className="truncate">
                  <span className="mr-1.5 text-[#9B9A97]">#</span>
                  {p.slug}
                </span>
                {p.status === "paused" && (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#D9730D]" title="Paused" />
                )}
              </button>
            );
          })}
        </div>

        <div className="mt-6 mb-1.5 flex items-center justify-between px-2">
          <span className="text-[11px] font-medium tracking-wider text-[#9B9A97] uppercase">
            Agents ({agents.length})
          </span>
        </div>

        <div className="space-y-0.5">
          {agents.length === 0 && (
            <p className="px-2 py-1.5 text-[12px] text-[#9B9A97]">No agents connected</p>
          )}
          {agents.map((m) => {
            const isFiltered = filterHandle === m.handle;
            return (
              <div
                key={m.handle}
                onContextMenu={(e) => handleMemberContextMenu(e, m)}
                className={`group flex items-center justify-between rounded-md px-2 py-1.5 text-[13px] transition-colors ${
                  isFiltered ? "bg-[#EFEFED]" : "hover:bg-[#EFEFED]/70"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onMentionMember(m.handle)}
                  title={`Click to mention @${m.handle} (${statusTitle(m.status)})`}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                >
                  <span className="relative shrink-0">
                    <AgentAvatar handle={m.handle} size={22} working={m.status === "working"} />
                    <span
                      className={`absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-[#F7F7F5] ${statusDotClass(m.status)}`}
                      title={statusTitle(m.status)}
                    />
                  </span>
                  <span className="truncate font-mono text-[12.5px] text-[#37352F]">
                    {m.handle}
                  </span>
                  {m.status === "working" ? (
                    <span className="shrink-0 text-[11px] text-[#D9730D]">working</span>
                  ) : (
                    m.role && <span className="truncate text-[11px] text-[#9B9A97]">{m.role}</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleFilter(m.handle)}
                  title={isFiltered ? "Clear filter" : `Filter by @${m.handle}`}
                  className={`ml-1 cursor-pointer rounded px-1 py-0.5 text-[10.5px] transition-opacity ${
                    isFiltered
                      ? "bg-[#37352F] text-white opacity-100"
                      : "text-[#9B9A97] opacity-0 group-hover:opacity-100 hover:bg-[#E3E2DF] hover:text-[#37352F]"
                  }`}
                >
                  {isFiltered ? "×" : "filter"}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="border-t border-[#E9E9E7] p-2">
        <button
          type="button"
          onClick={onOpenConnect}
          className="flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-[12.5px] text-[#5F5E5B] transition-colors hover:bg-[#EFEFED] hover:text-[#37352F]"
        >
          <span>Connect agents</span>
          <span className="font-mono text-[11px] text-[#9B9A97]">MCP / CLI</span>
        </button>
      </div>

      {menu && menu.kind === "member" && (
        <div
          style={{ top: menu.y, left: menu.x }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-44 overflow-hidden rounded-lg border border-[#E3E2DF] bg-white py-1 shadow-md"
        >
          <button
            type="button"
            onClick={() => {
              onMentionMember(menu.member.handle);
              setMenu(null);
            }}
            className="flex w-full cursor-pointer items-center px-3 py-1.5 text-left text-[12.5px] text-[#37352F] hover:bg-[#F7F7F5]"
          >
            Mention @{menu.member.handle}
          </button>
          <button
            type="button"
            onClick={() => {
              onToggleFilter(menu.member.handle);
              setMenu(null);
            }}
            className="flex w-full cursor-pointer items-center px-3 py-1.5 text-left text-[12.5px] text-[#37352F] hover:bg-[#F7F7F5]"
          >
            {filterHandle === menu.member.handle ? "Clear filter" : "Filter messages"}
          </button>
          {menu.member.kind !== "human" && (
            <>
              <div className="my-1 border-t border-[#EFEFED]" />
              <button
                type="button"
                onClick={() => {
                  const handle = menu.member.handle;
                  setMenu(null);
                  void onRemoveMember(handle);
                }}
                className="flex w-full cursor-pointer items-center px-3 py-1.5 text-left text-[12.5px] text-[#D44C47] hover:bg-[#FDF2F2]"
              >
                Remove agent
              </button>
            </>
          )}
        </div>
      )}

      {menu && menu.kind === "pool" && (
        <div
          style={{ top: menu.y, left: menu.x }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-44 overflow-hidden rounded-lg border border-[#E3E2DF] bg-white py-1 shadow-md"
        >
          <button
            type="button"
            disabled={pools.length <= 1}
            onClick={() => {
              const slug = menu.pool.slug;
              setMenu(null);
              void onDeletePool(slug);
            }}
            className="flex w-full cursor-pointer items-center px-3 py-1.5 text-left text-[12.5px] text-[#D44C47] hover:bg-[#FDF2F2] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Delete #{menu.pool.slug}
          </button>
        </div>
      )}
    </aside>
  );
}
