import { useEffect, useState } from "react";
import type { Pool } from "../types";
import { MarkdownBody } from "./MarkdownBody";

interface BoardViewProps {
  pool: Pool;
  onSaveBoard: (board: string) => Promise<void>;
}

export function BoardView({ pool, onSaveBoard }: BoardViewProps) {
  const [content, setContent] = useState(pool.board);
  const [mode, setMode] = useState<"preview" | "edit">("preview");
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setContent(pool.board);
  }, [pool.slug, pool.board]);

  const dirty = content !== pool.board;

  const handleSave = async () => {
    if (saving || !dirty) return;
    setSaving(true);
    try {
      await onSaveBoard(content);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-white">
      <div className="mx-auto max-w-[760px] px-6 py-8">
        <div className="mb-6 flex items-center justify-between border-b border-[#EFEFED] pb-4">
          <div>
            <h2 className="text-[18px] font-semibold tracking-tight text-[#37352F]">
              Shared Blackboard
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#787774]">
              Single source of truth for #{pool.slug}. Readable and editable by you and all agents
              via <span className="font-mono text-[11.5px]">pool_board_read</span> /{" "}
              <span className="font-mono text-[11.5px]">pool_board_update</span>.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMode((m) => (m === "edit" ? "preview" : "edit"))}
              className="cursor-pointer rounded-md border border-[#E3E2DF] bg-white px-2.5 py-1 text-[12px] font-medium text-[#5F5E5B] hover:bg-[#F7F7F5] hover:text-[#37352F]"
            >
              {mode === "edit" ? "Preview" : "Edit"}
            </button>
            {mode === "edit" && (
              <button
                type="button"
                disabled={!dirty || saving}
                onClick={() => void handleSave()}
                className="cursor-pointer rounded-md bg-[#37352F] px-3 py-1 text-[12px] font-medium text-white hover:bg-[#2A2824] disabled:cursor-not-allowed disabled:opacity-35"
              >
                {saving ? "Saving..." : savedNotice ? "Saved" : "Save"}
              </button>
            )}
          </div>
        </div>

        {mode === "edit" ? (
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "s") {
                e.preventDefault();
                void handleSave();
              }
            }}
            rows={20}
            className="w-full rounded-lg border border-[#E3E2DF] bg-[#FAFAF9] p-4 font-mono text-[13px] leading-relaxed text-[#37352F] outline-none focus:border-[#37352F]/45 focus:bg-white"
          />
        ) : (
          <div
            onDoubleClick={() => setMode("edit")}
            className="min-h-[320px] rounded-lg border border-[#EFEFED] bg-[#FAFAF9]/60 p-6"
          >
            <MarkdownBody content={content || "_Empty board. Click Edit to write shared context._"} />
          </div>
        )}
      </div>
    </div>
  );
}
