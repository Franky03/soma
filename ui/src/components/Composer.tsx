import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, Users } from "lucide-react";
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
        .filter((m) => m.kind !== "human" && m.handle !== "you")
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
    <div className="shrink-0 bg-white px-7 pt-2 pb-5">
      <div className="relative mx-auto max-w-[780px]">
        {workingMembers.length > 0 && (
          <div className="mb-2 flex items-center gap-2 px-1 text-[12px] text-[#787774]">
            <span className="flex items-center gap-1">
              {workingMembers.map((m) => (
                <AgentAvatar key={m.handle} handle={m.handle} size={18} working={true} />
              ))}
            </span>
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#D9730D]" />
            <span className="font-mono text-[12px] text-[#2F2E2B]">
              {workingMembers.map((m) => `@${m.handle}`).join(", ")}
            </span>
            <span>working...</span>
          </div>
        )}

        {suggestions.length > 0 && (
          <div className="absolute bottom-full left-0 z-20 mb-2 w-64 overflow-hidden rounded-lg border border-[#E3E2DF] bg-white p-1 shadow-[0_8px_24px_rgba(0,0,0,0.08)]">
            {suggestions.map((s, idx) => (
              <button
                key={s.handle}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertSuggestion(s.handle);
                }}
                className={`flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[12.5px] ${
                  idx === selectedIdx ? "bg-[#F5F5F3] text-[#2F2E2B]" : "text-[#5F5E5B]"
                }`}
              >
                <span className="flex items-center gap-2 font-mono font-medium">
                  {s.handle === "all" ? (
                    <span className="flex h-4 w-4 items-center justify-center rounded bg-[#F1F1EF]">
                      <Users className="h-3 w-3 text-[#787774]" strokeWidth={1.75} />
                    </span>
                  ) : (
                    <AgentAvatar handle={s.handle} size={16} />
                  )}
                  @{s.handle}
                </span>
                <span className="truncate pl-2 text-[11px] text-[#9B9A97]">{s.role}</span>
              </button>
            ))}
          </div>
        )}

        <div className="rounded-xl border border-[#E5E4E0] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.03)] transition-all focus-within:border-[#2F2E2B]/35 focus-within:shadow-[0_2px_10px_rgba(0,0,0,0.05)]">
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
            placeholder="Message this space... use @agent or @all to route"
            className="block max-h-[180px] w-full resize-none bg-transparent px-4 pt-3 pb-2 text-[14px] leading-relaxed text-[#2F2E2B] placeholder-[#A4A29E] outline-none"
          />
          <div className="flex items-center justify-between px-3.5 pb-2.5">
            <span className="text-[11px] text-[#A4A29E]">
              Enter to send · Shift+Enter for newline · @ to mention
            </span>
            <button
              type="button"
              disabled={!value.trim() || sending}
              onClick={() => void submit()}
              aria-label="Send message"
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-[#2F2E2B] text-white transition-all hover:bg-[#1B1A18] disabled:cursor-not-allowed disabled:opacity-25"
            >
              <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.2} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
