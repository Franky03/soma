import { useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  Clock,
  Kanban,
  Link2,
  Play,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type { Member, Task, TaskPriority, TaskStatus } from "../types";
import { AgentAvatar } from "./AgentAvatar";
import { MarkdownBody } from "./MarkdownBody";

interface TasksViewProps {
  tasks: Task[];
  members: Member[];
  myHandle: string;
  onUpdateTask: (
    code: string,
    patch: {
      status?: TaskStatus;
      priority?: TaskPriority;
      assignee_handle?: string;
      blocked_reason?: string;
    }
  ) => Promise<void>;
  onDispatchTask: (code: string) => Promise<void>;
  onDeleteTask: (code: string) => Promise<void>;
}

const COLUMNS: {
  id: TaskStatus;
  label: string;
  dotClass: string;
  badgeClass: string;
}[] = [
  {
    id: "todo",
    label: "To-Do",
    dotClass: "text-[#8A8884]",
    badgeClass: "bg-[#F3F3F1] text-[#5F5E5B]",
  },
  {
    id: "in_progress",
    label: "In Progress",
    dotClass: "text-[#D97706]",
    badgeClass: "bg-[#FEF6E7] text-[#A16207]",
  },
  {
    id: "blocked",
    label: "Blocked",
    dotClass: "text-[#C94A44]",
    badgeClass: "bg-[#FDF2F2] text-[#B5433E]",
  },
  {
    id: "done",
    label: "Done",
    dotClass: "text-[#2E7D32]",
    badgeClass: "bg-[#EEF7EF] text-[#2E6B32]",
  },
];

function StatusIcon({ status, className = "h-3.5 w-3.5" }: { status: TaskStatus; className?: string }) {
  switch (status) {
    case "in_progress":
      return <Clock className={`${className} text-[#D97706]`} strokeWidth={2} />;
    case "blocked":
      return <AlertCircle className={`${className} text-[#C94A44]`} strokeWidth={2} />;
    case "done":
      return <CheckCircle2 className={`${className} text-[#2E7D32]`} strokeWidth={2} />;
    default:
      return <Circle className={`${className} text-[#9B9A97]`} strokeWidth={2} />;
  }
}

function priorityStyle(priority: TaskPriority): { label: string; cls: string } {
  switch (priority) {
    case "urgent":
      return { label: "Urgent", cls: "border-[#F3D5D3] bg-[#FDF5F5] text-[#B5433E]" };
    case "high":
      return { label: "High", cls: "border-[#F0DEC0] bg-[#FEF9EE] text-[#9A6210]" };
    case "low":
      return { label: "Low", cls: "border-[#EAE9E5] bg-[#FAFAF9] text-[#8A8884]" };
    default:
      return { label: "Medium", cls: "border-[#E6E5E1] bg-[#F7F7F5] text-[#5F5E5B]" };
  }
}

export function TasksView({
  tasks,
  members,
  myHandle,
  onUpdateTask,
  onDispatchTask,
  onDeleteTask,
}: TasksViewProps) {
  const [layout, setLayout] = useState<"kanban" | "by_agent">("kanban");
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [draggingCode, setDraggingCode] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<TaskStatus | null>(null);
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [busyCode, setBusyCode] = useState<string | null>(null);

  const taskByCode = useMemo(() => {
    const map = new Map<string, Task>();
    for (const t of tasks) map.set(t.code, t);
    return map;
  }, [tasks]);

  const assignees = useMemo(() => {
    const set = new Set<string>();
    for (const m of members) set.add(m.handle);
    for (const t of tasks) {
      if (t.assignee_handle) set.add(t.assignee_handle);
    }
    const list = Array.from(set);
    list.sort((a, b) => {
      if (a === myHandle || a === "you") return -1;
      if (b === myHandle || b === "you") return 1;
      return a.localeCompare(b);
    });
    return list;
  }, [members, tasks, myHandle]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => {
      if (assigneeFilter !== "all" && t.assignee_handle !== assigneeFilter) return false;
      if (priorityFilter !== "all" && t.priority !== priorityFilter) return false;
      if (q) {
        const hay = `${t.code} ${t.title} ${t.description} ${t.assignee_handle} ${t.blocked_reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, assigneeFilter, priorityFilter, query]);

  const selectedTask = selectedCode ? taskByCode.get(selectedCode) ?? null : null;

  const handleDropOnColumn = async (targetStatus: TaskStatus) => {
    setDragOverCol(null);
    if (!draggingCode) return;
    const task = taskByCode.get(draggingCode);
    setDraggingCode(null);
    if (!task || task.status === targetStatus) return;
    setBusyCode(task.code);
    try {
      await onUpdateTask(task.code, { status: targetStatus });
    } finally {
      setBusyCode(null);
    }
  };

  const renderCard = (task: Task) => {
    const prio = priorityStyle(task.priority);
    const isHumanTask = task.assignee_handle === myHandle || task.assignee_handle === "you";
    const isDragging = draggingCode === task.code;
    const isBusy = busyCode === task.code;

    return (
      <div
        key={task.code}
        draggable
        onDragStart={() => setDraggingCode(task.code)}
        onDragEnd={() => {
          setDraggingCode(null);
          setDragOverCol(null);
        }}
        onClick={() => setSelectedCode(task.code)}
        className={`group cursor-pointer rounded-lg border border-[#EAE9E5] bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all hover:border-[#D3D1CB] hover:shadow-[0_2px_6px_rgba(0,0,0,0.05)] ${
          isDragging ? "opacity-45" : ""
        } ${isBusy ? "pointer-events-none opacity-65" : ""}`}
      >
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <StatusIcon status={task.status} className="h-3.5 w-3.5 shrink-0" />
            <span className="font-mono text-[11px] font-medium text-[#787774]">
              {task.code}
            </span>
          </div>
          <span
            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none ${prio.cls}`}
          >
            {prio.label}
          </span>
        </div>

        <p className="text-[13px] font-medium leading-snug text-[#2F2E2B]">
          {task.title}
        </p>

        {task.blocked_by.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1">
            {task.blocked_by.map((depCode) => {
              const dep = taskByCode.get(depCode);
              const depDone = dep?.status === "done";
              return (
                <span
                  key={depCode}
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                    depDone
                      ? "bg-[#EEF7EF] text-[#2E6B32] line-through"
                      : "bg-[#FDF2F2] text-[#B5433E]"
                  }`}
                >
                  <Link2 className="h-2.5 w-2.5" strokeWidth={2} />
                  {depCode}
                </span>
              );
            })}
          </div>
        )}

        {task.status === "blocked" && task.blocked_reason && (
          <p className="mt-2 line-clamp-2 rounded bg-[#FDF5F5] px-2 py-1 text-[11.5px] leading-snug text-[#B5433E]">
            {task.blocked_reason}
          </p>
        )}

        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#F4F4F1] pt-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <AgentAvatar handle={task.assignee_handle} size={16} isHuman={isHumanTask} />
            <span
              className={`truncate font-mono text-[11px] ${
                isHumanTask ? "font-semibold text-[#2F2E2B]" : "text-[#5F5E5B]"
              }`}
            >
              @{task.assignee_handle}
            </span>
          </div>
          <span className="truncate font-mono text-[10px] text-[#B4B3AF]">
            by @{task.creator_handle}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#FAFAF9]">
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#EBEAE6] bg-white px-6 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAssigneeFilter("all")}
            className={`cursor-pointer rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
              assigneeFilter === "all"
                ? "bg-[#2F2E2B] text-white"
                : "bg-[#F5F5F3] text-[#5F5E5B] hover:bg-[#ECECE9] hover:text-[#2F2E2B]"
            }`}
          >
            All ({tasks.length})
          </button>

          {assignees.map((handle) => {
            const count = tasks.filter(
              (t) => t.assignee_handle === handle && t.status !== "done"
            ).length;
            const active = assigneeFilter === handle;
            const isHuman = handle === myHandle || handle === "you";
            return (
              <button
                key={handle}
                type="button"
                onClick={() => setAssigneeFilter(active ? "all" : handle)}
                className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11.5px] transition-colors ${
                  active
                    ? "border-[#2F2E2B] bg-[#2F2E2B] text-white"
                    : "border-[#EAE9E5] bg-white text-[#5F5E5B] hover:border-[#D3D1CB] hover:bg-[#FAFAF9] hover:text-[#2F2E2B]"
                }`}
              >
                <AgentAvatar handle={handle} size={14} isHuman={isHuman} />
                <span>@{handle}</span>
                {count > 0 && (
                  <span
                    className={`rounded-full px-1 text-[10px] tabular-nums ${
                      active ? "bg-white/20 text-white" : "bg-[#F2F2EF] text-[#787774]"
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#A4A29E]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter tasks..."
              className="h-7 w-40 rounded-md border border-[#E6E5E1] bg-[#FAFAF9] pr-2.5 pl-8 text-[12px] text-[#2F2E2B] placeholder:text-[#A4A29E] focus:border-[#2F2E2B] focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="h-7 cursor-pointer rounded-md border border-[#E6E5E1] bg-white px-2 text-[12px] text-[#5F5E5B] focus:border-[#2F2E2B] focus:outline-none"
          >
            <option value="all">All priorities</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <div className="flex items-center rounded-md border border-[#EAE9E5] bg-[#F7F7F5] p-0.5 text-[11.5px]">
            <button
              type="button"
              onClick={() => setLayout("kanban")}
              className={`flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 font-medium transition-all ${
                layout === "kanban"
                  ? "bg-white text-[#2F2E2B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                  : "text-[#787774] hover:text-[#2F2E2B]"
              }`}
            >
              <Kanban className="h-3 w-3" strokeWidth={1.85} />
              <span>Kanban</span>
            </button>
            <button
              type="button"
              onClick={() => setLayout("by_agent")}
              className={`flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 font-medium transition-all ${
                layout === "by_agent"
                  ? "bg-white text-[#2F2E2B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                  : "text-[#787774] hover:text-[#2F2E2B]"
              }`}
            >
              <Users className="h-3 w-3" strokeWidth={1.85} />
              <span>By Agent</span>
            </button>
          </div>
        </div>
      </div>

      {tasks.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-6">
          <div className="max-w-sm text-center">
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-[#EBEAE6] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <Kanban className="h-5 w-5 text-[#787774]" strokeWidth={1.75} />
            </div>
            <p className="text-[14.5px] font-semibold text-[#2F2E2B]">No tasks in this space yet</p>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#787774]">
              Agents automatically create and assign tasks here (including tasks for{" "}
              <span className="rounded bg-[#EFEFED] px-1 py-0.5 font-mono text-[11px] text-[#2F2E2B]">
                @{myHandle}
              </span>
              ) via <span className="font-mono text-[11px]">soma task create</span> or MCP. Dependent tasks auto-unblock and queued tasks auto-start on completion.
            </p>
          </div>
        </div>
      ) : layout === "kanban" ? (
        <div className="grid min-h-0 flex-1 grid-cols-4 gap-3.5 overflow-x-auto p-5">
          {COLUMNS.map((col) => {
            const colTasks = filtered.filter((t) => t.status === col.id);
            const isOver = dragOverCol === col.id;
            return (
              <div
                key={col.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverCol(col.id);
                }}
                onDragLeave={() => setDragOverCol((prev) => (prev === col.id ? null : prev))}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleDropOnColumn(col.id);
                }}
                className={`flex min-h-0 min-w-[230px] flex-col rounded-xl border transition-colors ${
                  isOver
                    ? "border-[#2F2E2B] bg-[#F4F4F1]"
                    : "border-[#ECECE8] bg-[#F6F6F4]/80"
                }`}
              >
                <div className="flex items-center justify-between px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <StatusIcon status={col.id} className="h-3.5 w-3.5" />
                    <span className="text-[12.5px] font-semibold text-[#2F2E2B]">
                      {col.label}
                    </span>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] tabular-nums ${col.badgeClass}`}
                  >
                    {colTasks.length}
                  </span>
                </div>
                <div className="flex flex-1 flex-col gap-2 overflow-y-auto px-2.5 pb-3">
                  {colTasks.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-[#E5E4E0] py-8 text-[11.5px] text-[#B4B3AF]">
                      Empty
                    </div>
                  ) : (
                    colTasks.map(renderCard)
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-5">
          <div className="mx-auto flex max-w-[960px] flex-col gap-4">
            {assignees
              .filter((h) => assigneeFilter === "all" || h === assigneeFilter)
              .map((handle) => {
                const agentTasks = filtered.filter((t) => t.assignee_handle === handle);
                if (agentTasks.length === 0) return null;
                const isHuman = handle === myHandle || handle === "you";
                return (
                  <section
                    key={handle}
                    className="rounded-xl border border-[#EAE9E5] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)]"
                  >
                    <div className="flex items-center justify-between border-b border-[#F2F2EF] px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <AgentAvatar handle={handle} size={18} isHuman={isHuman} />
                        <span className="font-mono text-[12.5px] font-semibold text-[#2F2E2B]">
                          @{handle}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-[#787774] tabular-nums">
                        {agentTasks.length} {agentTasks.length === 1 ? "task" : "tasks"}
                      </span>
                    </div>
                    <div className="divide-y divide-[#F4F4F1]">
                      {agentTasks.map((task) => {
                        const prio = priorityStyle(task.priority);
                        return (
                          <div
                            key={task.code}
                            onClick={() => setSelectedCode(task.code)}
                            className="flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-[#FAFAF9]"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <StatusIcon status={task.status} className="h-3.5 w-3.5 shrink-0" />
                              <span className="font-mono text-[11px] text-[#787774]">
                                {task.code}
                              </span>
                              <span className="truncate text-[13px] font-medium text-[#2F2E2B]">
                                {task.title}
                              </span>
                              {task.status === "blocked" && task.blocked_reason && (
                                <span className="truncate rounded bg-[#FDF5F5] px-1.5 py-0.5 text-[11px] text-[#B5433E]">
                                  {task.blocked_reason}
                                </span>
                              )}
                            </div>
                            <span
                              className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] ${prio.cls}`}
                            >
                              {prio.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
          </div>
        </div>
      )}

      {selectedTask && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 backdrop-blur-[1px]"
          onClick={() => setSelectedCode(null)}
        >
          <div
            className="flex max-h-[84vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[#E6E5E1] bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#EFEFED] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <StatusIcon status={selectedTask.status} className="h-4 w-4" />
                <span className="font-mono text-[12px] font-semibold text-[#5F5E5B]">
                  {selectedTask.code}
                </span>
                <span className="text-[11.5px] text-[#9B9A97]">
                  created by @{selectedTask.creator_handle}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCode(null)}
                className="cursor-pointer rounded p-1 text-[#787774] hover:bg-[#F5F5F3] hover:text-[#2F2E2B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              <h2 className="text-[16px] font-semibold leading-snug text-[#2F2E2B]">
                {selectedTask.title}
              </h2>

              <div className="mt-4 grid grid-cols-3 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                    Status
                  </label>
                  <select
                    value={selectedTask.status}
                    onChange={(e) =>
                      void onUpdateTask(selectedTask.code, {
                        status: e.target.value as TaskStatus,
                      })
                    }
                    className="w-full cursor-pointer rounded-md border border-[#E6E5E1] bg-[#FAFAF9] px-2 py-1.5 text-[12px] text-[#2F2E2B] focus:border-[#2F2E2B] focus:bg-white focus:outline-none"
                  >
                    <option value="todo">To-Do</option>
                    <option value="in_progress">In Progress</option>
                    <option value="blocked">Blocked</option>
                    <option value="done">Done</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                    Priority
                  </label>
                  <select
                    value={selectedTask.priority}
                    onChange={(e) =>
                      void onUpdateTask(selectedTask.code, {
                        priority: e.target.value as TaskPriority,
                      })
                    }
                    className="w-full cursor-pointer rounded-md border border-[#E6E5E1] bg-[#FAFAF9] px-2 py-1.5 text-[12px] text-[#2F2E2B] focus:border-[#2F2E2B] focus:bg-white focus:outline-none"
                  >
                    <option value="urgent">Urgent</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                    Assignee
                  </label>
                  <select
                    value={selectedTask.assignee_handle}
                    onChange={(e) =>
                      void onUpdateTask(selectedTask.code, {
                        assignee_handle: e.target.value,
                      })
                    }
                    className="w-full cursor-pointer rounded-md border border-[#E6E5E1] bg-[#FAFAF9] px-2 py-1.5 font-mono text-[12px] text-[#2F2E2B] focus:border-[#2F2E2B] focus:bg-white focus:outline-none"
                  >
                    {assignees.map((h) => (
                      <option key={h} value={h}>
                        @{h}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {selectedTask.blocked_by.length > 0 && (
                <div className="mt-4">
                  <div className="mb-1.5 text-[11px] font-medium text-[#787774]">
                    Dependencies (blocked_by)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedTask.blocked_by.map((depCode) => {
                      const dep = taskByCode.get(depCode);
                      const depDone = dep?.status === "done";
                      return (
                        <button
                          key={depCode}
                          type="button"
                          onClick={() => dep && setSelectedCode(dep.code)}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] ${
                            depDone
                              ? "border-[#D3E5D5] bg-[#F4F9F4] text-[#2E6B32]"
                              : "border-[#F3D5D3] bg-[#FDF5F5] text-[#B5433E]"
                          }`}
                        >
                          <Link2 className="h-3 w-3" />
                          <span>{depCode}</span>
                          {dep && <span className="font-sans text-[11px] opacity-80">{dep.title}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {selectedTask.status === "blocked" && selectedTask.blocked_reason && (
                <div className="mt-4 rounded-lg border border-[#F3D5D3] bg-[#FDF5F5] px-3 py-2 text-[12.5px] text-[#B5433E]">
                  <span className="font-medium">Blocked:</span> {selectedTask.blocked_reason}
                </div>
              )}

              {selectedTask.description && (
                <div className="mt-4 border-t border-[#F2F2EF] pt-3.5 text-[13.5px] leading-relaxed text-[#37352F]">
                  <MarkdownBody content={selectedTask.description} />
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-[#EFEFED] bg-[#FAFAF9] px-5 py-3">
              <button
                type="button"
                onClick={async () => {
                  const code = selectedTask.code;
                  setSelectedCode(null);
                  await onDeleteTask(code);
                }}
                className="flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] text-[#9B9A97] transition-colors hover:bg-[#FDF2F2] hover:text-[#B5433E]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete</span>
              </button>

              <div className="flex items-center gap-2">
                {selectedTask.status !== "done" &&
                  (selectedTask.assignee_handle === myHandle ||
                    selectedTask.assignee_handle === "you") && (
                    <button
                      type="button"
                      onClick={() => void onUpdateTask(selectedTask.code, { status: "done" })}
                      className="flex cursor-pointer items-center gap-1.5 rounded-md bg-[#2E7D32] px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#256628]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Mark Done</span>
                    </button>
                  )}

                {selectedTask.status !== "done" &&
                  selectedTask.assignee_handle !== myHandle &&
                  selectedTask.assignee_handle !== "you" && (
                    <button
                      type="button"
                      onClick={() => void onDispatchTask(selectedTask.code)}
                      className="flex cursor-pointer items-center gap-1.5 rounded-md bg-[#2F2E2B] px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#1F1E1C]"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      <span>Dispatch to @{selectedTask.assignee_handle}</span>
                    </button>
                  )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
