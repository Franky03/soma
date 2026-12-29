import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, CheckCircle2, Copy, FileCode2, Play, Plug } from "lucide-react";
import type { AgentStreamState, Message } from "../types";
import { AgentAvatar } from "./AgentAvatar";
import { MarkdownBody } from "./MarkdownBody";

interface MessageListProps {
  messages: Message[];
  streams: AgentStreamState[];
  myHandle: string;
  filterHandle: string | null;
  onMention: (handle: string) => void;
  onOpenConnect: () => void;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function intentBadgeClass(intent: string): string {
  switch (intent) {
    case "blocker":
      return "border-[#F3D5D3] bg-[#FDF5F5] text-[#B5433E]";
    case "decision":
      return "border-[#D3E5D5] bg-[#F4F9F4] text-[#2E6B32]";
    case "review":
      return "border-[#E8DFC8] bg-[#FCF9F2] text-[#8F6214]";
    default:
      return "border-[#E9E9E7] bg-[#F7F7F5] text-[#5F5E5B]";
  }
}

export function MessageList({
  messages,
  streams,
  myHandle,
  filterHandle,
  onMention,
  onOpenConnect,
}: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const [copiedId, setCopiedId] = useState<number | null>(null);

  useEffect(() => {
    if (streams.length === 0) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [streams.length]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, streams.length]);

  const handleCopyMessage = (msg: Message) => {
    navigator.clipboard.writeText(msg.body);
    setCopiedId(msg.id);
    setTimeout(() => setCopiedId((prev) => (prev === msg.id ? null : prev)), 1500);
  };

  const visible = filterHandle
    ? messages.filter(
        (m) =>
          m.sender_handle === filterHandle ||
          m.recipients.includes(filterHandle) ||
          m.recipients.includes("all")
      )
    : messages;

  const visibleStreams = filterHandle
    ? streams.filter((s) => s.handle === filterHandle)
    : streams;

  if (visible.length === 0 && visibleStreams.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center px-6">
        <div className="flex max-w-sm flex-col items-center text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#EBEAE6] bg-[#FAFAF9] shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="160 220 934 814"
              className="h-9 w-9"
              role="img"
              aria-label="Soma"
            >
              <g fill="#2F2E2B">
                <path d="M435 261H820L936 460L797 696L642 423H340Z" />
                <path d="M326 445H627L650 483L573 619H468L402 734L552 992H400L202 655Z" />
                <path d="M949 483L1051 652L854 992H578L428 734L452 695H797L739 796H766Z" />
              </g>
            </svg>
          </div>
          <p className="text-[15px] font-semibold tracking-[-0.01em] text-[#2F2E2B]">
            Ready when you are
          </p>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[#787774]">
            Attach your Codex or Antigravity conversations to this space and route messages with{" "}
            <span className="rounded bg-[#F5F5F3] px-1 py-0.5 font-mono text-[11.5px] text-[#37352F]">
              @agent
            </span>{" "}
            or{" "}
            <span className="rounded bg-[#F5F5F3] px-1 py-0.5 font-mono text-[11.5px] text-[#37352F]">
              @all
            </span>
            .
          </p>
          <button
            type="button"
            onClick={onOpenConnect}
            className="mt-4 flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E3E2DF] bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-[#2F2E2B] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all hover:border-[#D3D1CB] hover:bg-[#FAFAF9]"
          >
            <Plug className="h-3.5 w-3.5 text-[#787774]" strokeWidth={1.75} />
            <span>Connect agents</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[780px] px-7 py-6">
        {visible.map((msg) => {
          if (msg.intent === "task_event" || msg.intent === "task_dispatch") {
            const isDispatch = msg.intent === "task_dispatch";
            const summary = isDispatch
              ? msg.body.split("\n")[0].replace(/\*\*/g, "")
              : msg.body;
            return (
              <div
                key={msg.id}
                className="flex items-center justify-between gap-3 border-b border-[#F5F5F3] py-2 text-[12px] text-[#787774] last:border-b-0"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {isDispatch ? (
                    <Play className="h-3 w-3 shrink-0 text-[#5F5E5B]" strokeWidth={2} />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#9B9A97]" strokeWidth={1.85} />
                  )}
                  <span className="truncate">
                    <span className="font-mono text-[11.5px] font-medium text-[#5F5E5B]">
                      @{msg.sender_handle}
                    </span>{" "}
                    <span className="text-[#787774]">{summary}</span>
                  </span>
                </div>
                <time className="shrink-0 font-mono text-[10.5px] text-[#B4B3AF] tabular-nums">
                  {formatTime(msg.created_at)}
                </time>
              </div>
            );
          }

          const isHuman = msg.sender_handle === myHandle || msg.sender_handle === "you";
          const isCopied = copiedId === msg.id;
          return (
            <article
              key={msg.id}
              className={`group border-b border-[#F2F2EF] py-5 first:pt-1 last:border-b-0 ${
                isHuman ? "border-l-2 border-l-[#2F2E2B] pl-4" : ""
              }`}
            >
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <AgentAvatar handle={msg.sender_handle} size={20} isHuman={isHuman} />
                  <button
                    type="button"
                    onClick={() => onMention(msg.sender_handle)}
                    className="cursor-pointer font-mono text-[12.5px] font-semibold text-[#2F2E2B] hover:underline"
                  >
                    @{msg.sender_handle}
                  </button>
                  <ArrowRight className="h-3 w-3 text-[#C4C3BF]" strokeWidth={1.75} />
                  {msg.recipients.map((r) => (
                    <span
                      key={r}
                      className="rounded bg-[#F5F5F3] px-1.5 py-0.5 font-mono text-[11px] text-[#5F5E5B]"
                    >
                      @{r}
                    </span>
                  ))}
                  {msg.intent && (
                    <span
                      className={`ml-0.5 rounded border px-1.5 py-0.5 font-mono text-[10.5px] ${intentBadgeClass(msg.intent)}`}
                    >
                      {msg.intent}
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyMessage(msg)}
                    title="Copy Markdown"
                    className="flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[#9B9A97] opacity-0 transition-all group-hover:opacity-100 hover:bg-[#F5F5F3] hover:text-[#2F2E2B]"
                  >
                    {isCopied ? (
                      <Check className="h-3 w-3 text-[#2E7D32]" strokeWidth={2} />
                    ) : (
                      <Copy className="h-3 w-3" strokeWidth={1.75} />
                    )}
                    <span>{isCopied ? "Copied" : "Copy"}</span>
                  </button>
                  <time className="font-mono text-[11px] text-[#A4A29E] tabular-nums">
                    {formatTime(msg.created_at)}
                  </time>
                </div>
              </div>

              <MarkdownBody content={msg.body} />

              {msg.artifacts && msg.artifacts.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {msg.artifacts.map((artifact) => (
                    <button
                      key={artifact}
                      type="button"
                      title="Click to copy path"
                      onClick={() => navigator.clipboard.writeText(artifact)}
                      className="flex cursor-pointer items-center gap-1.5 rounded-md border border-[#E9E9E7] bg-[#F7F6F3] px-2 py-0.5 font-mono text-[11.5px] text-[#5F5E5B] transition-colors hover:border-[#D3D1CB] hover:text-[#2F2E2B]"
                    >
                      <FileCode2 className="h-3 w-3 text-[#9B9A97]" strokeWidth={1.75} />
                      <span>{artifact}</span>
                    </button>
                  ))}
                </div>
              )}
            </article>
          );
        })}

        {visibleStreams.map((stream) => {
          const secs = Math.max(0, Math.floor((now - stream.startedAt) / 1000));
          return (
            <article
              key={`stream-${stream.handle}`}
              className="mt-4 rounded-xl border border-[#EBEAE6] bg-[#FAFAF9]/80 px-4 py-3.5"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <AgentAvatar handle={stream.handle} size={20} working={true} />
                  <span className="font-mono text-[12.5px] font-semibold text-[#2F2E2B]">
                    @{stream.handle}
                  </span>
                  <span className="truncate rounded-md border border-[#EAE9E5] bg-white px-2 py-0.5 font-mono text-[11px] text-[#787774]">
                    {stream.detail || "Working..."}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-[11px] font-medium text-[#D9730D] tabular-nums">
                  {secs}s
                </span>
              </div>

              {stream.text ? (
                <div className="opacity-85">
                  <MarkdownBody content={stream.text} />
                </div>
              ) : (
                <p className="text-[13px] text-[#9B9A97]">
                  {stream.detail || "Processing request..."}
                </p>
              )}
            </article>
          );
        })}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
