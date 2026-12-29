import { useEffect, useState } from "react";
import { Check, Copy, Globe, RefreshCw, Shield, X } from "lucide-react";
import { configureShare, getShareInfo } from "../api";
import type { ShareSpaceInfo } from "../types";

interface ShareModalProps {
  poolSlug: string;
  onClose: () => void;
  onUpdated: () => void;
}

export function ShareModal({ poolSlug, onClose, onUpdated }: ShareModalProps) {
  const [info, setInfo] = useState<ShareSpaceInfo | null>(null);
  const [mode, setMode] = useState<"tunnel" | "custom">("tunnel");
  const [customUrl, setCustomUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    getShareInfo(poolSlug)
      .then((res) => {
        if (cancelled) return;
        setInfo(res);
        if (!res.cloudflared_available && !res.tunnel_url) {
          setMode("custom");
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load share info");
      });
    return () => {
      cancelled = true;
    };
  }, [poolSlug]);

  const applyConfig = async (patch: {
    enabled: boolean;
    rotate_token?: boolean;
    guest_can_edit_board?: boolean;
    use_tunnel?: boolean;
    custom_url?: string;
  }) => {
    setBusy(true);
    setError("");
    try {
      const res = await configureShare(poolSlug, patch);
      setInfo(res);
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update share settings");
    } finally {
      setBusy(false);
    }
  };

  const effectiveInvite =
    info?.share_enabled && info.invite_token
      ? mode === "custom" && customUrl.trim()
        ? `soma://join?url=${customUrl.trim().replace(/\/+$/, "")}&space=${poolSlug}&token=${info.invite_token}`
        : info.invite_link
      : null;

  const handleCopy = () => {
    if (!effectiveInvite) return;
    navigator.clipboard.writeText(effectiveInvite);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#E5E4E0] bg-white shadow-[0_20px_50px_rgba(0,0,0,0.14)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#EFEFED] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#EBEAE6] bg-[#FAFAF9]">
              <Globe className="h-4 w-4 text-[#2F2E2B]" strokeWidth={1.75} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[#2F2E2B]">
                Share #{poolSlug}
              </h2>
              <p className="text-[12px] text-[#787774]">
                Scoped strictly to this single space. Other spaces stay private.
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

        <div className="space-y-5 p-6">
          {!info ? (
            <p className="text-[13px] text-[#9B9A97]">Loading...</p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-4 rounded-xl border border-[#EBEAE6] bg-[#FAFAF9] p-4">
                <div>
                  <div className="text-[13.5px] font-medium text-[#2F2E2B]">Share this space</div>
                  <div className="mt-0.5 text-[12px] text-[#787774]">
                    Generate a scoped invite link so another Soma user can join #{poolSlug}.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  role="switch"
                  aria-checked={info.share_enabled}
                  onClick={() =>
                    void applyConfig({
                      enabled: !info.share_enabled,
                      use_tunnel: !info.share_enabled && mode === "tunnel" && info.cloudflared_available,
                      custom_url: mode === "custom" ? customUrl : undefined,
                    })
                  }
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
                    info.share_enabled ? "bg-[#2F2E2B]" : "bg-[#D3D1CB]"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                      info.share_enabled ? "translate-x-[18px]" : "translate-x-[3px]"
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 rounded-xl border border-[#EBEAE6] bg-white p-4">
                <div>
                  <div className="text-[13px] font-medium text-[#2F2E2B]">
                    Allow guests to edit Board
                  </div>
                  <div className="mt-0.5 text-[12px] text-[#787774]">
                    When off, guests can read the Shared Blackboard but cannot modify it.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  role="switch"
                  aria-checked={info.guest_can_edit_board}
                  onClick={() =>
                    void applyConfig({
                      enabled: info.share_enabled,
                      guest_can_edit_board: !info.guest_can_edit_board,
                      custom_url: mode === "custom" ? customUrl : undefined,
                    })
                  }
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
                    info.guest_can_edit_board ? "bg-[#2F2E2B]" : "bg-[#D3D1CB]"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                      info.guest_can_edit_board ? "translate-x-[18px]" : "translate-x-[3px]"
                    }`}
                  />
                </button>
              </div>

              {info.share_enabled && (
                <div className="space-y-3">
                  <div className="flex items-center gap-1 rounded-lg border border-[#EAE9E5] bg-[#F7F7F5] p-0.5 text-[12px]">
                    <button
                      type="button"
                      onClick={() => setMode("tunnel")}
                      className={`flex-1 cursor-pointer rounded-md py-1 font-medium transition-all ${
                        mode === "tunnel"
                          ? "bg-white text-[#2F2E2B] shadow-[0_1px_2px_rgba(0,0,0,0.05)]"
                          : "text-[#787774] hover:text-[#2F2E2B]"
                      }`}
                    >
                      Quick Tunnel (cloudflared)
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode("custom")}
                      className={`flex-1 cursor-pointer rounded-md py-1 font-medium transition-all ${
                        mode === "custom"
                          ? "bg-white text-[#2F2E2B] shadow-[0_1px_2px_rgba(0,0,0,0.05)]"
                          : "text-[#787774] hover:text-[#2F2E2B]"
                      }`}
                    >
                      Tailscale / Custom URL
                    </button>
                  </div>

                  {mode === "tunnel" ? (
                    info.cloudflared_available ? (
                      !info.tunnel_url && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void applyConfig({ enabled: true, use_tunnel: true })
                          }
                          className="w-full cursor-pointer rounded-lg border border-[#E5E4E0] bg-[#FAFAF9] py-2 text-[12.5px] font-medium text-[#2F2E2B] hover:bg-[#F1F1EF] disabled:opacity-50"
                        >
                          {busy ? "Starting tunnel..." : "Start Cloudflare Quick Tunnel"}
                        </button>
                      )
                    ) : (
                      <div className="rounded-lg border border-[#E9E9E7] bg-[#FAFAF9] p-3 text-[12px] text-[#5F5E5B]">
                        <span className="font-mono text-[#2F2E2B]">cloudflared</span> is not
                        installed. Run{" "}
                        <span className="rounded bg-[#EFEFED] px-1.5 py-0.5 font-mono text-[11.5px]">
                          brew install cloudflared
                        </span>{" "}
                        or switch to <strong>Tailscale / Custom URL</strong>.
                      </div>
                    )
                  ) : (
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[#5F5E5B]">
                        Your Tailscale or reachable URL
                      </label>
                      <input
                        type="text"
                        value={customUrl}
                        onChange={(e) => setCustomUrl(e.target.value)}
                        placeholder="http://100.x.y.z:7777"
                        className="w-full rounded-lg border border-[#E5E4E0] bg-white px-3 py-1.5 font-mono text-[12.5px] text-[#2F2E2B] outline-none focus:border-[#2F2E2B]/40"
                      />
                    </div>
                  )}

                  {effectiveInvite && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-medium text-[#2F2E2B]">Invite link</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void applyConfig({
                                enabled: true,
                                rotate_token: true,
                                use_tunnel: mode === "tunnel" && Boolean(info.tunnel_url),
                                custom_url: mode === "custom" ? customUrl : undefined,
                              })
                            }
                            className="flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[11.5px] text-[#787774] hover:bg-[#F5F5F3] hover:text-[#2F2E2B]"
                          >
                            <RefreshCw className="h-3 w-3" strokeWidth={1.75} />
                            <span>Rotate</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleCopy}
                            className="flex cursor-pointer items-center gap-1 rounded bg-[#2F2E2B] px-2.5 py-0.5 text-[11.5px] font-medium text-white hover:bg-[#1B1A18]"
                          >
                            {copied ? (
                              <Check className="h-3 w-3" strokeWidth={2} />
                            ) : (
                              <Copy className="h-3 w-3" strokeWidth={1.75} />
                            )}
                            <span>{copied ? "Copied" : "Copy invite"}</span>
                          </button>
                        </div>
                      </div>
                      <div className="overflow-x-auto rounded-lg border border-[#E9E9E7] bg-[#F7F6F3] p-2.5 font-mono text-[11.5px] break-all text-[#37352F]">
                        {effectiveInvite}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-2 text-[11.5px] text-[#787774]">
                    <Shield className="h-3.5 w-3.5 shrink-0 text-[#9B9A97]" strokeWidth={1.75} />
                    <span>
                      Guests can only access #{poolSlug}. All other spaces, settings, and your
                      local Codex sessions return 403 Forbidden.
                    </span>
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-[#F3D5D3] bg-[#FDF5F5] px-3 py-2 text-[12px] text-[#B5433E]">
                  {error}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
