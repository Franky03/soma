import { useCallback, useEffect, useState } from "react";
import {
  createPool,
  deletePool,
  getPoolDetail,
  listPools,
  postMessage,
  removeMember,
  subscribePoolEvents,
  updatePool,
} from "./api";
import { BoardView } from "./components/BoardView";
import { Composer } from "./components/Composer";
import { ConnectModal } from "./components/ConnectModal";
import { Header, type PoolView } from "./components/Header";
import { MessageList } from "./components/MessageList";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import type { AgentStreamState, Member, Message, Pool, PoolEvent } from "./types";

export function App() {
  const [pools, setPools] = useState<Pool[]>([]);
  const [activeSlug, setActiveSlug] = useState<string>("");
  const [activePool, setActivePool] = useState<Pool | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [streams, setStreams] = useState<Record<string, AgentStreamState>>({});
  const [view, setView] = useState<PoolView>("chat");
  const [filterHandle, setFilterHandle] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [showConnect, setShowConnect] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const loadPools = useCallback(async (preferSlug?: string) => {
    const data = await listPools();
    setPools(data);
    if (preferSlug && data.some((p) => p.slug === preferSlug)) {
      setActiveSlug(preferSlug);
    } else if (data.length > 0) {
      setActiveSlug((prev) => (prev && data.some((p) => p.slug === prev) ? prev : data[0].slug));
    }
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      for (let attempt = 0; attempt < 25 && active; attempt++) {
        try {
          await loadPools();
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 150));
        }
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [loadPools]);

  useEffect(() => {
    const onFocus = () => setUnreadCount(0);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  useEffect(() => {
    if (!activeSlug) return;
    document.title =
      unreadCount > 0 ? `(${unreadCount}) # ${activeSlug} — soma` : `# ${activeSlug} — soma`;
  }, [activeSlug, unreadCount]);

  useEffect(() => {
    if (!activeSlug) return;
    let cancelled = false;
    setFilterHandle(null);
    setView("chat");
    setStreams({});

    getPoolDetail(activeSlug).then((detail) => {
      if (cancelled) return;
      setActivePool(detail.pool);
      setMembers(detail.members);
      setMessages(detail.messages);
    });

    const unsubscribe = subscribePoolEvents(activeSlug, (ev: PoolEvent) => {
      if (ev.type === "message_created") {
        setMessages((prev) =>
          prev.some((m) => m.id === ev.message.id) ? prev : [...prev, ev.message]
        );
        if (
          document.hidden &&
          ev.message.sender_handle !== "you" &&
          (ev.message.recipients.includes("you") || ev.message.recipients.includes("all"))
        ) {
          setUnreadCount((c) => c + 1);
        }
      } else if (ev.type === "member_updated") {
        setMembers((prev) => {
          const exists = prev.some((m) => m.handle === ev.member.handle);
          if (!exists) return [...prev, ev.member];
          return prev.map((m) => (m.handle === ev.member.handle ? ev.member : m));
        });
      } else if (ev.type === "member_removed") {
        setMembers((prev) => prev.filter((m) => m.handle !== ev.handle));
        setFilterHandle((prev) => (prev === ev.handle ? null : prev));
      } else if (ev.type === "pool_updated") {
        setActivePool(ev.pool);
        setPools((prev) => prev.map((p) => (p.slug === ev.pool.slug ? ev.pool : p)));
      } else if (ev.type === "agent_stream") {
        setStreams((prev) => {
          if (ev.done) {
            const next = { ...prev };
            delete next[ev.handle];
            return next;
          }
          const existing = prev[ev.handle];
          return {
            ...prev,
            [ev.handle]: {
              handle: ev.handle,
              phase: ev.phase,
              detail: ev.detail,
              text: ev.text || existing?.text || "",
              startedAt: existing?.startedAt ?? Date.now(),
            },
          };
        });
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [activeSlug]);

  const handleCreatePool = async (slug: string, name?: string) => {
    const pool = await createPool(slug, name);
    await loadPools(pool.slug);
  };

  const handleDeletePool = async (slug: string) => {
    if (pools.length <= 1) return;
    await deletePool(slug);
    const remaining = pools.filter((p) => p.slug !== slug);
    setPools(remaining);
    if (activeSlug === slug && remaining.length > 0) {
      setActiveSlug(remaining[0].slug);
      setView("chat");
    }
  };

  const handleMention = (handle: string) => {
    const tag = `@${handle} `;
    setDraft((prev) => (prev.endsWith(" ") || prev.length === 0 ? prev + tag : `${prev} ${tag}`));
    setView("chat");
  };

  const handleSend = async (body: string) => {
    if (!activeSlug) return;
    const { message, pool } = await postMessage(activeSlug, body);
    setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
    setActivePool(pool);
  };

  const handleTogglePause = async () => {
    if (!activePool) return;
    const nextStatus = activePool.status === "paused" ? "active" : "paused";
    const updated = await updatePool(activePool.slug, {
      status: nextStatus,
      reset_hops: nextStatus === "active",
    });
    setActivePool(updated);
  };

  const handleResetHops = async () => {
    if (!activePool) return;
    const updated = await updatePool(activePool.slug, {
      status: "active",
      reset_hops: true,
    });
    setActivePool(updated);
  };

  const handleSaveSettings = async (patch: {
    hop_limit_enabled: boolean;
    max_auto_hops: number;
    guidelines: string;
    reset_hops?: boolean;
  }) => {
    if (!activePool) return;
    const updated = await updatePool(activePool.slug, patch);
    setActivePool(updated);
    setPools((prev) => prev.map((p) => (p.slug === updated.slug ? updated : p)));
  };

  const handleSaveBoard = async (board: string) => {
    if (!activePool) return;
    const updated = await updatePool(activePool.slug, { board });
    setActivePool(updated);
    setPools((prev) => prev.map((p) => (p.slug === updated.slug ? updated : p)));
  };

  const handleRemoveMember = async (handle: string) => {
    if (!activeSlug) return;
    await removeMember(activeSlug, handle);
    setMembers((prev) => prev.filter((m) => m.handle !== handle));
    setFilterHandle((prev) => (prev === handle ? null : prev));
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-white text-[#37352F]">
      <Sidebar
        pools={pools}
        activeSlug={activeSlug}
        members={members}
        filterHandle={filterHandle}
        onSelectPool={setActiveSlug}
        onCreatePool={handleCreatePool}
        onDeletePool={handleDeletePool}
        onMentionMember={handleMention}
        onToggleFilter={(h) => {
          setFilterHandle((prev) => (prev === h ? null : h));
          setView("chat");
        }}
        onRemoveMember={handleRemoveMember}
        onOpenConnect={() => setShowConnect(true)}
      />

      <main className="flex min-w-0 flex-1 flex-col bg-white">
        {activePool ? (
          <>
            <Header
              pool={activePool}
              view={view}
              filterHandle={filterHandle}
              onChangeView={setView}
              onClearFilter={() => setFilterHandle(null)}
              onTogglePause={() => void handleTogglePause()}
              onResetHops={() => void handleResetHops()}
            />
            {view === "chat" && (
              <>
                <MessageList
                  messages={messages}
                  streams={Object.values(streams)}
                  filterHandle={filterHandle}
                  onMention={handleMention}
                />
                <Composer
                  members={members}
                  value={draft}
                  onChange={setDraft}
                  onSend={handleSend}
                />
              </>
            )}
            {view === "board" && (
              <BoardView pool={activePool} onSaveBoard={handleSaveBoard} />
            )}
            {view === "settings" && (
              <SettingsView
                pool={activePool}
                canDelete={pools.length > 1}
                onSaveSettings={handleSaveSettings}
                onResetHops={handleResetHops}
                onDeletePool={handleDeletePool}
              />
            )}
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center text-[13.5px] text-[#9B9A97]">
            Loading...
          </div>
        )}
      </main>

      {showConnect && activeSlug && (
        <ConnectModal poolSlug={activeSlug} onClose={() => setShowConnect(false)} />
      )}
    </div>
  );
}
