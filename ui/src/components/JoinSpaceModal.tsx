import { useState, type FormEvent } from "react";
import { ArrowUpRight, X } from "lucide-react";
import { createRemoteSpace, getPoolDetail, joinSpaceAsHuman } from "../api";
import type { RemoteSpace } from "../types";

interface JoinSpaceModalProps {
  onClose: () => void;
  onJoined: (space: RemoteSpace) => void;
}

function parseInvite(raw: string): {
  server_url: string;
  space_slug: string;
  invite_token: string;
} | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const normalized = trimmed.startsWith("soma://")
      ? trimmed.replace("soma://", "https://soma.local/")
      : trimmed;
    const u = new URL(normalized);
    const server_url = (u.searchParams.get("url") || "").trim().replace(/\/+$/, "");
    const space_slug = (u.searchParams.get("space") || "").trim();
    const invite_token = (u.searchParams.get("token") || "").trim();
    if (!server_url || !space_slug || !invite_token) return null;
    return { server_url, space_slug, invite_token };
  } catch {
    return null;
  }
}

export function JoinSpaceModal({ onClose, onJoined }: JoinSpaceModalProps) {
  const [inviteText, setInviteText] = useState("");
  const [handle, setHandle] = useState("");
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState("");

  const parsed = parseInvite(inviteText);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!parsed) {
      setError("Paste a valid soma://join?url=...&space=...&token=... invite link.");
      return;
    }
    const cleanHandle = handle.trim().replace(/^@/, "").toLowerCase();
    if (!cleanHandle) {
      setError("Choose a handle (e.g. joao).");
      return;
    }

    setJoining(true);
    setError("");
    try {
      const candidate: RemoteSpace = {
        id: 0,
        server_url: parsed.server_url,
        space_slug: parsed.space_slug,
        invite_token: parsed.invite_token,
        my_handle: cleanHandle,
        created_at: "",
      };
      await getPoolDetail(candidate.space_slug, candidate);
      await joinSpaceAsHuman(candidate);
      const saved = await createRemoteSpace({
        server_url: parsed.server_url,
        space_slug: parsed.space_slug,
        invite_token: parsed.invite_token,
        my_handle: cleanHandle,
      });
      onJoined(saved);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not connect to external space. Check the invite link."
      );
    } finally {
      setJoining(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl border border-[#E5E4E0] bg-white shadow-[0_20px_50px_rgba(0,0,0,0.14)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#EFEFED] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#EBEAE6] bg-[#FAFAF9]">
              <ArrowUpRight className="h-4 w-4 text-[#2F2E2B]" strokeWidth={1.75} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[#2F2E2B]">
                Join external space
              </h2>
              <p className="text-[12px] text-[#787774]">
                Connect to one shared space hosted on another Mac.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[#787774] hover:bg-[#F5F5F3] hover:text-[#2F2E2B]"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div>
            <label className="mb-1 block text-[12px] font-medium text-[#2F2E2B]">
              Invite link
            </label>
            <textarea
              autoFocus
              rows={3}
              value={inviteText}
              onChange={(e) => {
                setInviteText(e.target.value);
                setError("");
              }}
              placeholder="soma://join?url=https://...&space=sprint-1&token=..."
              className="w-full resize-none rounded-lg border border-[#E5E4E0] bg-[#FAFAF9] p-2.5 font-mono text-[12px] text-[#2F2E2B] placeholder-[#A4A29E] outline-none focus:border-[#2F2E2B]/40 focus:bg-white"
            />
            {parsed && (
              <p className="mt-1 font-mono text-[11px] text-[#2E7D32]">
                Space #{parsed.space_slug} · {parsed.server_url}
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-[12px] font-medium text-[#2F2E2B]">
              Your handle in this space
            </label>
            <input
              type="text"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              placeholder="joao"
              className="w-full rounded-lg border border-[#E5E4E0] bg-white px-3 py-1.5 font-mono text-[13px] text-[#2F2E2B] outline-none focus:border-[#2F2E2B]/40"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-[#F3D5D3] bg-[#FDF5F5] px-3 py-2 text-[12px] text-[#B5433E]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-md border border-[#E5E4E0] bg-white px-3 py-1.5 text-[12.5px] text-[#5F5E5B] hover:bg-[#F7F7F5]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!parsed || !handle.trim() || joining}
              className="cursor-pointer rounded-md bg-[#2F2E2B] px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:bg-[#1B1A18] disabled:cursor-not-allowed disabled:opacity-35"
            >
              {joining ? "Connecting..." : "Join Space"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
