import { useEffect, useState } from "react";
import { Check, Eye, Pencil } from "lucide-react";
import type { Pool } from "../types";
import { MarkdownBody } from "./MarkdownBody";

interface BoardViewProps {
  pool: Pool;
  canEdit: boolean;
  onSaveBoard: (board: string) => Promise<void>;
}

export function BoardView({ pool, canEdit, onSaveBoard }: BoardViewProps) {
  const [content, setContent] = useState(pool.board);
  const [mode, setMode] = useState<"preview" | "edit">("preview");
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setContent(pool.board);
    if (!canEdit) setMode("preview");
  }, [pool.slug, pool.board, canEdit]);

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
      <div className="mx-auto max-w-[780px] px-7 py-8">
        <div className="mb-6 flex items-center justify-between border-b border-[#EFEFED] pb-4">
          <div>
            <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-[#2F2E2B]">
              Shared Blackboard
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#787774]">
              Single source of truth for #{pool.slug}. Readable and editable by you and all agents.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {canEdit ? (
              <>
                <button
                  type="button"
                  onClick={() => setMode((m) => (m === "edit" ? "preview" : "edit"))}
                  className="flex cursor-pointer items-center gap-1.5 rounded-md border border-[#E5E4E0] bg-white px-2.5 py-1 text-[12px] font-medium text-[#5F5E5B] shadow-[0_1px_2px_rgba(0,0,0,0.02)] hover:border-[#D3D1CB] hover:bg-[#FAFAF9] hover:text-[#2F2E2B]"
                >
                  {mode === "edit" ? (
                    <>
                      <Eye className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Preview</span>
                    </>
                  ) : (
                    <>
                      <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Edit</span>
                    </>
                  )}
                </button>
                {mode === "edit" && (
                  <button
                    type="button"
                    disabled={!dirty || saving}
                    onClick={() => void handleSave()}
                    className="flex cursor-pointer items-center gap-1 rounded-md bg-[#2F2E2B] px-3 py-1 text-[12px] font-medium text-white hover:bg-[#1B1A18] disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    {savedNotice && <Check className="h-3.5 w-3.5" strokeWidth={2} />}
                    <span>{saving ? "Saving..." : savedNotice ? "Saved" : "Save"}</span>
                  </button>
                )}
              </>
            ) : (
              <span className="rounded-md border border-[#EBEAE6] bg-[#F7F7F5] px-2.5 py-1 text-[11.5px] text-[#787774]">
                Read-only
              </span>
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
            className="w-full rounded-xl border border-[#E5E4E0] bg-[#FAFAF9] p-4 font-mono text-[13px] leading-relaxed text-[#2F2E2B] outline-none focus:border-[#2F2E2B]/40 focus:bg-white"
          />
        ) : (
          <div
            onDoubleClick={() => {
              if (canEdit) setMode("edit");
            }}
            className="min-h-[320px] rounded-xl border border-[#EFEFED] bg-[#FAFAF9]/60 p-6"
          >
            <MarkdownBody
              content={content || "_Empty board. Click Edit to write shared context._"}
            />
          </div>
        )}
      </div>
    </div>
  );
}
