import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { AtSign, Filter, Globe, Hash, LogOut, Plug, Plus, Trash2, X } from "lucide-react";
import { isMacDesktop } from "../api";
import type { Member, Pool, RemoteSpace } from "../types";
import { AgentAvatar } from "./AgentAvatar";

interface SidebarProps {
  pools: Pool[];
  remoteSpaces: RemoteSpace[];
  activeLocalSlug: string | null;
  activeRemoteId: number | null;
  members: Member[];
  filterHandle: string | null;
  onSelectLocalPool: (slug: string) => void;
  onSelectRemoteSpace: (space: RemoteSpace) => void;
  onCreatePool: (slug: string, name?: string) => Promise<void>;
  onDeletePool: (slug: string) => Promise<void>;
  onLeaveRemoteSpace: (space: RemoteSpace) => Promise<void>;
  onOpenJoinSpace: () => void;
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

interface RemoteMenuState {
  kind: "remote";
  x: number;
  y: number;
  space: RemoteSpace;
}

type ContextMenuState = MemberMenuState | PoolMenuState | RemoteMenuState;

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
      return "Ready";
    case "working":
      return "Working";
    default:
      return "Offline";
  }
}

export function Sidebar({
  pools,
  remoteSpaces,
  activeLocalSlug,
  activeRemoteId,
  members,
  filterHandle,
  onSelectLocalPool,
  onSelectRemoteSpace,
  onCreatePool,
  onDeletePool,
  onLeaveRemoteSpace,
  onOpenJoinSpace,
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

  const handleRemoteContextMenu = (e: MouseEvent, space: RemoteSpace) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ kind: "remote", x: e.clientX, y: e.clientY, space });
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
    <aside className="flex h-full w-[240px] shrink-0 flex-col border-r border-[#EBEAE6] bg-[#F7F7F5] select-none">
      {isMacDesktop() && <div data-tauri-drag-region className="h-7 w-full shrink-0" />}
      <div
        data-tauri-drag-region
        className="flex h-11 items-center justify-between px-4"
      >
        <div className="flex items-center gap-2">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="160 220 934 814"
            className="h-6 w-6 shrink-0"
            role="img"
            aria-label="Soma"
          >
            <g fill="#111111">
              <path d="M435 261H820L936 460L797 696L642 423H340Z" />
              <path d="M326 445H627L650 483L573 619H468L402 734L552 992H400L202 655Z" />
              <path d="M949 483L1051 652L854 992H578L428 734L452 695H797L739 796H766Z" />
            </g>
          </svg>
          <span className="text-[14px] font-semibold tracking-[-0.015em] text-[#2F2E2B]">
            Soma
          </span>
        </div>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          title="New space"
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[#787774] transition-colors hover:bg-[#EAE9E5] hover:text-[#2F2E2B]"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={1.85} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 py-2">
        <div className="mb-1.5 flex items-center justify-between px-2">
          <span className="text-[10.5px] font-medium tracking-[0.06em] text-[#9B9A97] uppercase">
            Spaces
          </span>
          <span className="font-mono text-[10.5px] text-[#B4B3AE] tabular-nums">
            {pools.length}
          </span>
        </div>

        {creating && (
          <form onSubmit={handleSubmit} className="mb-2 px-0.5">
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
              placeholder="space-name"
              className="w-full rounded-md border border-[#D3D1CB] bg-white px-2.5 py-1.5 text-[12.5px] text-[#37352F] shadow-[0_1px_2px_rgba(0,0,0,0.03)] outline-none focus:border-[#37352F]/45"
            />
          </form>
        )}

        <div className="space-y-0.5">
          {pools.map((p) => {
            const active = activeLocalSlug === p.slug && activeRemoteId === null;
            return (
              <button
                key={p.slug}
                type="button"
                onClick={() => onSelectLocalPool(p.slug)}
                onContextMenu={(e) => handlePoolContextMenu(e, p)}
                className={`flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[13px] transition-all ${
                  active
                    ? "bg-white font-medium text-[#2F2E2B] shadow-[0_1px_2px_rgba(0,0,0,0.05)] ring-1 ring-black/[0.05]"
                    : "text-[#5F5E5B] hover:bg-[#ECEBE7]/80 hover:text-[#2F2E2B]"
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  <Hash
                    className={`h-3.5 w-3.5 shrink-0 ${
                      active ? "text-[#787774]" : "text-[#B4B3AE]"
                    }`}
                    strokeWidth={1.75}
                  />
                  <span className="truncate">{p.slug}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {p.share_enabled && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-[#2E7D32]"
                      title="Shared space"
                    />
                  )}
                  {p.status === "paused" && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-[#D9730D]"
                      title="Paused"
                    />
                  )}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-5 mb-1.5 flex items-center justify-between px-2">
          <span className="text-[10.5px] font-medium tracking-[0.06em] text-[#9B9A97] uppercase">
            Shared
          </span>
          <button
            type="button"
            onClick={onOpenJoinSpace}
            title="Join external space"
            className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-[#9B9A97] transition-colors hover:bg-[#EAE9E5] hover:text-[#2F2E2B]"
          >
            <Plus className="h-3 w-3" strokeWidth={2} />
          </button>
        </div>

        <div className="space-y-0.5">
          {remoteSpaces.length === 0 ? (
            <button
              type="button"
              onClick={onOpenJoinSpace}
              className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-[12px] text-[#9B9A97] transition-colors hover:bg-[#ECEBE7]/70 hover:text-[#5F5E5B]"
            >
              <Globe className="h-3 w-3 shrink-0" strokeWidth={1.75} />
              <span>Join external space...</span>
            </button>
          ) : (
            remoteSpaces.map((rs) => {
              const active = activeRemoteId === rs.id;
              return (
                <button
                  key={rs.id}
                  type="button"
                  onClick={() => onSelectRemoteSpace(rs)}
                  onContextMenu={(e) => handleRemoteContextMenu(e, rs)}
                  className={`flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[13px] transition-all ${
                    active
                      ? "bg-white font-medium text-[#2F2E2B] shadow-[0_1px_2px_rgba(0,0,0,0.05)] ring-1 ring-black/[0.05]"
                      : "text-[#5F5E5B] hover:bg-[#ECEBE7]/80 hover:text-[#2F2E2B]"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    <Globe
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active ? "text-[#2E7D32]" : "text-[#9B9A97]"
                      }`}
                      strokeWidth={1.75}
                    />
                    <span className="truncate">{rs.space_slug}</span>
                  </span>
                  <span className="ml-1 shrink-0 font-mono text-[10.5px] text-[#9B9A97]">
                    @{rs.my_handle}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="mt-6 mb-1.5 flex items-center justify-between px-2">
          <span className="text-[10.5px] font-medium tracking-[0.06em] text-[#9B9A97] uppercase">
            Agents
          </span>
          <span className="font-mono text-[10.5px] text-[#B4B3AE] tabular-nums">
            {agents.length}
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
                  isFiltered
                    ? "bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] ring-1 ring-black/[0.04]"
                    : "hover:bg-[#ECEBE7]/75"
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
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-[12px] font-medium text-[#2F2E2B]">
                      {m.handle}
                    </span>
                    {m.status === "working" ? (
                      <span className="block text-[10.5px] leading-tight text-[#D9730D]">
                        working...
                      </span>
                    ) : (
                      m.role && (
                        <span className="block truncate text-[10.5px] leading-tight text-[#9B9A97]">
                          {m.role}
                        </span>
                      )
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onToggleFilter(m.handle)}
                  title={isFiltered ? "Clear filter" : `Filter by @${m.handle}`}
                  className={`ml-1 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded transition-all ${
                    isFiltered
                      ? "bg-[#37352F] text-white opacity-100"
                      : "text-[#9B9A97] opacity-0 group-hover:opacity-100 hover:bg-[#E3E2DF] hover:text-[#2F2E2B]"
                  }`}
                >
                  {isFiltered ? (
                    <X className="h-3 w-3" strokeWidth={2} />
                  ) : (
                    <Filter className="h-3 w-3" strokeWidth={1.75} />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="border-t border-[#EBEAE6] p-2.5">
        <button
          type="button"
          onClick={onOpenConnect}
          className="flex w-full cursor-pointer items-center justify-between rounded-md border border-[#E6E5E1] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#37352F] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all hover:border-[#D3D1CB] hover:bg-[#FAFAF9]"
        >
          <span className="flex items-center gap-1.5">
            <Plug className="h-3.5 w-3.5 text-[#787774]" strokeWidth={1.75} />
            <span>Connect agents</span>
          </span>
          <span className="font-mono text-[10.5px] text-[#9B9A97]">Codex · Claude</span>
        </button>
      </div>

      {menu && menu.kind === "member" && (
        <div
          style={{ top: menu.y, left: menu.x }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-48 overflow-hidden rounded-lg border border-[#E3E2DF] bg-white p-1 shadow-[0_8px_24px_rgba(0,0,0,0.1)]"
        >
          <button
            type="button"
            onClick={() => {
              onMentionMember(menu.member.handle);
              setMenu(null);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] text-[#37352F] hover:bg-[#F5F5F3]"
          >
            <AtSign className="h-3.5 w-3.5 text-[#787774]" strokeWidth={1.75} />
            <span className="truncate">Mention @{menu.member.handle}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onToggleFilter(menu.member.handle);
              setMenu(null);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] text-[#37352F] hover:bg-[#F5F5F3]"
          >
            <Filter className="h-3.5 w-3.5 text-[#787774]" strokeWidth={1.75} />
            <span>
              {filterHandle === menu.member.handle ? "Clear filter" : "Filter messages"}
            </span>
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
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] text-[#D44C47] hover:bg-[#FDF2F2]"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Remove agent</span>
              </button>
            </>
          )}
        </div>
      )}

      {menu && menu.kind === "pool" && (
        <div
          style={{ top: menu.y, left: menu.x }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-48 overflow-hidden rounded-lg border border-[#E3E2DF] bg-white p-1 shadow-[0_8px_24px_rgba(0,0,0,0.1)]"
        >
          <button
            type="button"
            disabled={pools.length <= 1}
            onClick={() => {
              const slug = menu.pool.slug;
              setMenu(null);
              void onDeletePool(slug);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] text-[#D44C47] hover:bg-[#FDF2F2] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span className="truncate">Delete #{menu.pool.slug}</span>
          </button>
        </div>
      )}
      {menu && menu.kind === "remote" && (
        <div
          style={{ top: menu.y, left: menu.x }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-48 overflow-hidden rounded-lg border border-[#E3E2DF] bg-white p-1 shadow-[0_8px_24px_rgba(0,0,0,0.1)]"
        >
          <button
            type="button"
            onClick={() => {
              const target = menu.space;
              setMenu(null);
              void onLeaveRemoteSpace(target);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] text-[#D44C47] hover:bg-[#FDF2F2]"
          >
            <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span className="truncate">Leave #{menu.space.space_slug}</span>
          </button>
        </div>
      )}
    </aside>
  );
}
