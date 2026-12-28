import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Member } from "../types";
import { AgentAvatar } from "./AgentAvatar";

interface ComposerProps {
  members: Member[];
  value: string;
  onChange: (next: string) => void;
  onSend: (body: string) => Promise<void>;
}

export function Composer({ members, value, onChange, onSend }: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [sending, setSending] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [cursorPos, setCursorPos] = useState(0);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [value]);

  const mentionMatch = useMemo(() => {
    const before = value.slice(0, cursorPos);
    const m = before.match(/(?:^|\s)@([a-zA-Z0-9_-]*)$/);
    if (!m) return null;
    return {
      query: m[1].toLowerCase(),
      start: before.length - m[1].length - 1,
    };
  }, [value, cursorPos]);

  const suggestions = useMemo(() => {
    if (!mentionMatch) return [];
    const allOpts = [
      { handle: "all", role: "all agents" },
      ...members
        .filter((m) => m.handle !== "you")
        .map((m) => ({ handle: m.handle, role: m.role || m.kind })),
    ];
    return allOpts.filter((o) => o.handle.toLowerCase().startsWith(mentionMatch.query));
  }, [mentionMatch, members]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [mentionMatch?.query]);

  const insertSuggestion = (handle: string) => {
    if (!mentionMatch) return;
    const next =
      value.slice(0, mentionMatch.start) + `@${handle} ` + value.slice(cursorPos);
    onChange(next);
    const nextCursor = mentionMatch.start + handle.length + 2;
    setCursorPos(nextCursor);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const submit = async () => {
    const trimmed = value.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      await onSend(trimmed);
      onChange("");
      setCursorPos(0);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => (i + 1) % suggestions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        insertSuggestion(suggestions[selectedIdx].handle);
        return;
      }
      if (e.key === "Escape") {
        setCursorPos(0);
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  const workingMembers = useMemo(
    () => members.filter((m) => m.kind !== "human" && m.status === "working"),
    [members]
  );

  return (
    <div className="shrink-0 bg-white px-6 pt-2 pb-5">
      <div className="relative mx-auto max-w-[760px]">
        {workingMembers.length > 0 && (
          <div className="mb-2 flex items-center gap-2 px-1 text-[12px] text-[#787774]">
            <span className="flex items-center gap-1">
              {workingMembers.map((m) => (
                <AgentAvatar key={m.handle} handle={m.handle} size={18} working={true} />
              ))}
            </span>
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#D9730D]" />
            <span className="font-mono text-[#37352F]">
              {workingMembers.map((m) => `@${m.handle}`).join(", ")}
            </span>
            <span>working...</span>
          </div>
        )}
        {suggestions.length > 0 && (
          <div className="absolute bottom-full left-0 z-20 mb-1.5 w-64 overflow-hidden rounded-lg border border-[#E3E2DF] bg-white py-1 shadow-sm">
            {suggestions.map((s, idx) => (
              <button
                key={s.handle}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertSuggestion(s.handle);
                }}
                className={`flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-left text-[12.5px] ${
                  idx === selectedIdx ? "bg-[#F1F1EF] text-[#37352F]" : "text-[#5F5E5B]"
                }`}
              >
                <span className="flex items-center gap-2 font-mono font-medium">
                  {s.handle !== "all" && <AgentAvatar handle={s.handle} size={16} />}
                  @{s.handle}
                </span>
                <span className="truncate pl-2 text-[11px] text-[#9B9A97]">{s.role}</span>
              </button>
            ))}
          </div>
        )}

        <div className="rounded-lg border border-[#E3E2DF] bg-white transition-colors focus-within:border-[#37352F]/45">
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              setCursorPos(e.target.selectionStart ?? e.target.value.length);
            }}
            onClick={(e) => setCursorPos(e.currentTarget.selectionStart ?? 0)}
            onKeyUp={(e) => setCursorPos(e.currentTarget.selectionStart ?? 0)}
            onKeyDown={handleKeyDown}
            placeholder="Write a message... use @agent or @all to route"
            className="block max-h-[180px] w-full resize-none bg-transparent px-3.5 pt-3 pb-2 text-[14px] leading-relaxed text-[#37352F] placeholder-[#A4A29E] outline-none"
          />
          <div className="flex items-center justify-between px-3 pb-2.5">
            <span className="text-[11.5px] text-[#9B9A97]">
              Enter to send · Shift+Enter for newline · @ to mention
            </span>
            <button
              type="button"
              disabled={!value.trim() || sending}
              onClick={() => void submit()}
              className="cursor-pointer rounded-md bg-[#37352F] px-3 py-1 text-[12px] font-medium text-white transition-opacity hover:bg-[#2A2824] disabled:cursor-not-allowed disabled:opacity-35"
            >
              {sending ? "Sending..." : "Send"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
