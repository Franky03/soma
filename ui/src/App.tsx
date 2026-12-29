import { useCallback, useEffect, useState } from "react";
import {
  createPool,
  deletePool,
  deleteRemoteSpace,
  deleteTask,
  dispatchTask,
  getPoolDetail,
  listPools,
  listRemoteSpaces,
  postMessage,
  removeMember,
  subscribePoolEvents,
  updatePool,
  updateTask,
} from "./api";
import { BoardView } from "./components/BoardView";
import { Composer } from "./components/Composer";
import { ConnectModal } from "./components/ConnectModal";
import { Header, type PoolView } from "./components/Header";
import { JoinSpaceModal } from "./components/JoinSpaceModal";
import { MessageList } from "./components/MessageList";
import { SettingsView } from "./components/SettingsView";
import { ShareModal } from "./components/ShareModal";
import { Sidebar } from "./components/Sidebar";
import { TasksView } from "./components/TasksView";
import type {
  AgentStreamState,
  Member,
  Message,
  Pool,
  PoolEvent,
  RemoteSpace,
  Task,
  TaskPriority,
  TaskStatus,
} from "./types";

export function App() {
  const [pools, setPools] = useState<Pool[]>([]);
  const [remoteSpaces, setRemoteSpaces] = useState<RemoteSpace[]>([]);
  const [activeLocalSlug, setActiveLocalSlug] = useState<string | null>(null);
  const [activeRemote, setActiveRemote] = useState<RemoteSpace | null>(null);
  const [activePool, setActivePool] = useState<Pool | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [streams, setStreams] = useState<Record<string, AgentStreamState>>({});
  const [view, setView] = useState<PoolView>("chat");
  const [filterHandle, setFilterHandle] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [showConnect, setShowConnect] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const activeSlug = activeRemote ? activeRemote.space_slug : activeLocalSlug ?? "";
  const myHandle = activeRemote ? activeRemote.my_handle : "you";

  const loadPools = useCallback(async (preferSlug?: string) => {
    const [localList, remoteList] = await Promise.all([listPools(), listRemoteSpaces()]);
    setPools(localList);
    setRemoteSpaces(remoteList);
    if (preferSlug && localList.some((p) => p.slug === preferSlug)) {
      setActiveRemote(null);
      setActiveLocalSlug(preferSlug);
    } else if (localList.length > 0) {
      setActiveLocalSlug((prev) =>
        prev && localList.some((p) => p.slug === prev) ? prev : localList[0].slug
      );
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

    getPoolDetail(activeSlug, activeRemote).then((detail) => {
      if (cancelled) return;
      setActivePool(detail.pool);
      setMembers(detail.members);
      setMessages(detail.messages);
      setTasks(detail.tasks ?? []);
    });

    const unsubscribe = subscribePoolEvents(
      activeSlug,
      (ev: PoolEvent) => {
        if (ev.type === "message_created") {
          setMessages((prev) =>
            prev.some((m) => m.id === ev.message.id) ? prev : [...prev, ev.message]
          );
          if (
            document.hidden &&
            ev.message.sender_handle !== myHandle &&
            (ev.message.recipients.includes(myHandle) || ev.message.recipients.includes("all"))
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
          if (!activeRemote) {
            setPools((prev) => prev.map((p) => (p.slug === ev.pool.slug ? ev.pool : p)));
          }
        } else if (ev.type === "task_created") {
          setTasks((prev) =>
            prev.some((t) => t.code === ev.task.code) ? prev : [...prev, ev.task]
          );
        } else if (ev.type === "task_updated") {
          setTasks((prev) => {
            const exists = prev.some((t) => t.code === ev.task.code);
            if (!exists) return [...prev, ev.task];
            return prev.map((t) => (t.code === ev.task.code ? ev.task : t));
          });
        } else if (ev.type === "task_deleted") {
          setTasks((prev) => prev.filter((t) => t.code !== ev.code));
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
      },
      activeRemote
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [activeSlug, activeRemote, myHandle]);

  const handleSelectLocalPool = (slug: string) => {
    setActiveRemote(null);
    setActiveLocalSlug(slug);
  };

  const handleSelectRemoteSpace = (space: RemoteSpace) => {
    setActiveRemote(space);
  };

  const handleCreatePool = async (slug: string, name?: string) => {
    const pool = await createPool(slug, name);
    await loadPools(pool.slug);
  };

  const handleDeletePool = async (slug: string) => {
    if (pools.length <= 1) return;
    await deletePool(slug);
    const remaining = pools.filter((p) => p.slug !== slug);
    setPools(remaining);
    if (!activeRemote && activeLocalSlug === slug && remaining.length > 0) {
      setActiveLocalSlug(remaining[0].slug);
      setView("chat");
    }
  };

  const handleLeaveRemoteSpace = async (space: RemoteSpace) => {
    await deleteRemoteSpace(space.id);
    const remaining = remoteSpaces.filter((s) => s.id !== space.id);
    setRemoteSpaces(remaining);
    if (activeRemote?.id === space.id) {
      setActiveRemote(null);
      if (pools.length > 0) {
        setActiveLocalSlug(pools[0].slug);
      }
      setView("chat");
    }
  };

  const handleJoinedRemote = (space: RemoteSpace) => {
    setRemoteSpaces((prev) => {
      const exists = prev.some((s) => s.id === space.id);
      return exists ? prev.map((s) => (s.id === space.id ? space : s)) : [...prev, space];
    });
    setActiveRemote(space);
    setShowJoin(false);
  };

  const handleMention = (handle: string) => {
    const tag = `@${handle} `;
    setDraft((prev) => (prev.endsWith(" ") || prev.length === 0 ? prev + tag : `${prev} ${tag}`));
    setView("chat");
  };

  const handleSend = async (body: string) => {
    if (!activeSlug) return;
    const { message, pool } = await postMessage(activeSlug, body, myHandle, undefined, activeRemote);
    setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
    setActivePool(pool);
  };

  const handleTogglePause = async () => {
    if (!activePool || activeRemote) return;
    const nextStatus = activePool.status === "paused" ? "active" : "paused";
    const updated = await updatePool(activePool.slug, {
      status: nextStatus,
      reset_hops: nextStatus === "active",
    });
    setActivePool(updated);
  };

  const handleResetHops = async () => {
    if (!activePool || activeRemote) return;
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
    if (!activePool || activeRemote) return;
    const updated = await updatePool(activePool.slug, patch);
    setActivePool(updated);
    setPools((prev) => prev.map((p) => (p.slug === updated.slug ? updated : p)));
  };

  const handleSaveBoard = async (board: string) => {
    if (!activePool) return;
    const updated = await updatePool(activePool.slug, { board }, activeRemote);
    setActivePool(updated);
    if (!activeRemote) {
      setPools((prev) => prev.map((p) => (p.slug === updated.slug ? updated : p)));
    }
  };

  const handleRemoveMember = async (handle: string) => {
    if (!activeSlug) return;
    await removeMember(activeSlug, handle, activeRemote);
    setMembers((prev) => prev.filter((m) => m.handle !== handle));
    setFilterHandle((prev) => (prev === handle ? null : prev));
  };

  const handleUpdateTask = async (
    code: string,
    patch: {
      status?: TaskStatus;
      priority?: TaskPriority;
      assignee_handle?: string;
      blocked_reason?: string;
    }
  ) => {
    if (!activeSlug) return;
    const { task } = await updateTask(
      activeSlug,
      code,
      { ...patch, actor_handle: myHandle },
      activeRemote
    );
    setTasks((prev) => prev.map((t) => (t.code === task.code ? task : t)));
  };

  const handleDispatchTask = async (code: string) => {
    if (!activeSlug) return;
    const task = await dispatchTask(activeSlug, code, activeRemote);
    setTasks((prev) => prev.map((t) => (t.code === task.code ? task : t)));
  };

  const handleDeleteTask = async (code: string) => {
    if (!activeSlug) return;
    await deleteTask(activeSlug, code, activeRemote);
    setTasks((prev) => prev.filter((t) => t.code !== code));
  };

  const canEditBoard = !activeRemote || Boolean(activePool?.guest_can_edit_board);
  const openTaskCount = tasks.filter((t) => t.status !== "done").length;
  const blockedTaskCount = tasks.filter((t) => t.status === "blocked").length;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-white text-[#37352F]">
      <Sidebar
        pools={pools}
        remoteSpaces={remoteSpaces}
        activeLocalSlug={activeLocalSlug}
        activeRemoteId={activeRemote?.id ?? null}
        members={members}
        filterHandle={filterHandle}
        onSelectLocalPool={handleSelectLocalPool}
        onSelectRemoteSpace={handleSelectRemoteSpace}
        onCreatePool={handleCreatePool}
        onDeletePool={handleDeletePool}
        onLeaveRemoteSpace={handleLeaveRemoteSpace}
        onOpenJoinSpace={() => setShowJoin(true)}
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
              remoteSpace={activeRemote}
              view={view}
              agentCount={members.filter((m) => m.kind !== "human" && m.handle !== "you").length}
              openTaskCount={openTaskCount}
              blockedTaskCount={blockedTaskCount}
              filterHandle={filterHandle}
              onChangeView={setView}
              onClearFilter={() => setFilterHandle(null)}
              onTogglePause={() => void handleTogglePause()}
              onResetHops={() => void handleResetHops()}
              onOpenShare={() => setShowShare(true)}
            />
            {view === "chat" && (
              <>
                <MessageList
                  messages={messages}
                  streams={Object.values(streams)}
                  myHandle={myHandle}
                  filterHandle={filterHandle}
                  onMention={handleMention}
                  onOpenConnect={() => setShowConnect(true)}
                />
                <Composer
                  members={members}
                  value={draft}
                  onChange={setDraft}
                  onSend={handleSend}
                />
              </>
            )}
            {view === "tasks" && (
              <TasksView
                tasks={tasks}
                members={members}
                myHandle={myHandle}
                onUpdateTask={handleUpdateTask}
                onDispatchTask={handleDispatchTask}
                onDeleteTask={handleDeleteTask}
              />
            )}
            {view === "board" && (
              <BoardView
                pool={activePool}
                canEdit={canEditBoard}
                onSaveBoard={handleSaveBoard}
              />
            )}
            {view === "settings" && !activeRemote && (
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
        <ConnectModal
          poolSlug={activeSlug}
          remoteSpace={activeRemote}
          onClose={() => setShowConnect(false)}
        />
      )}

      {showShare && activeLocalSlug && !activeRemote && (
        <ShareModal
          poolSlug={activeLocalSlug}
          onClose={() => setShowShare(false)}
          onUpdated={() => void loadPools(activeLocalSlug)}
        />
      )}

      {showJoin && (
        <JoinSpaceModal
          onClose={() => setShowJoin(false)}
          onJoined={handleJoinedRemote}
        />
      )}
    </div>
  );
}
