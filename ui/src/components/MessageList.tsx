import { useEffect, useRef, useState } from "react";
import type { AgentStreamState, Message } from "../types";
import { AgentAvatar } from "./AgentAvatar";
import { MarkdownBody } from "./MarkdownBody";

interface MessageListProps {
  messages: Message[];
  streams: AgentStreamState[];
  filterHandle: string | null;
  onMention: (handle: string) => void;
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

export function MessageList({ messages, streams, filterHandle, onMention }: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (streams.length === 0) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [streams.length]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, streams.length]);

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
        <div className="max-w-sm text-center">
          <p className="text-[14.5px] font-medium text-[#37352F]">No messages yet</p>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[#787774]">
            Connect your Codex or Antigravity conversations via{" "}
            <span className="font-medium text-[#37352F]">Connect agents</span> and delegate here
            using <span className="font-mono text-[12px]">@handle</span> or{" "}
            <span className="font-mono text-[12px]">@all</span>.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[760px] px-6 py-6">
        {visible.map((msg) => {
          const isHuman = msg.sender_handle === "you";
          return (
            <article
              key={msg.id}
              className={`border-b border-[#F1F1EF] py-5 first:pt-1 last:border-b-0 ${
                isHuman ? "border-l-2 border-l-[#37352F] pl-4" : ""
              }`}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <AgentAvatar handle={msg.sender_handle} size={20} isHuman={isHuman} />
                  <button
                    type="button"
                    onClick={() => onMention(msg.sender_handle)}
                    className="cursor-pointer font-mono text-[12.5px] font-semibold text-[#37352F] hover:underline"
                  >
                    @{msg.sender_handle}
                  </button>
                  <span className="text-[12px] text-[#B4B3AE]">→</span>
                  {msg.recipients.map((r) => (
                    <span
                      key={r}
                      className="rounded bg-[#F1F1EF] px-1.5 py-0.5 font-mono text-[11.5px] text-[#5F5E5B]"
                    >
                      @{r}
                    </span>
                  ))}
                  {msg.intent && (
                    <span
                      className={`ml-1 rounded border px-1.5 py-0.5 font-mono text-[10.5px] ${intentBadgeClass(msg.intent)}`}
                    >
                      {msg.intent}
                    </span>
                  )}
                </div>
                <time className="shrink-0 font-mono text-[11px] text-[#9B9A97]">
                  {formatTime(msg.created_at)}
                </time>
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
                      className="cursor-pointer rounded border border-[#E9E9E7] bg-[#F7F6F3] px-2 py-0.5 font-mono text-[11.5px] text-[#5F5E5B] transition-colors hover:border-[#D3D1CB] hover:text-[#37352F]"
                    >
                      {artifact}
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
              className="border-t border-[#F1F1EF] py-5"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <AgentAvatar handle={stream.handle} size={20} working={true} />
                  <span className="font-mono text-[12.5px] font-semibold text-[#37352F]">
                    @{stream.handle}
                  </span>
                  <span className="truncate rounded border border-[#EFEFED] bg-[#FAFAF9] px-2 py-0.5 font-mono text-[11px] text-[#787774]">
                    {stream.detail || "Working..."}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-[#D9730D]">{secs}s</span>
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
