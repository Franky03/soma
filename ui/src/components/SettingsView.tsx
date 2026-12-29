import { useEffect, useState } from "react";
import { Check, RotateCcw, Trash2 } from "lucide-react";
import type { Pool } from "../types";

interface SettingsViewProps {
  pool: Pool;
  canDelete: boolean;
  onSaveSettings: (patch: {
    hop_limit_enabled: boolean;
    max_auto_hops: number;
    guidelines: string;
    reset_hops?: boolean;
  }) => Promise<void>;
  onResetHops: () => Promise<void>;
  onDeletePool: (slug: string) => Promise<void>;
}

const PROTOCOL_PRESETS: { id: string; label: string; text: string }[] = [
  {
    id: "mirror",
    label: "Full Output (Mirror Chat)",
    text: `Soma is the shared workspace that replaces copy-pasting between chats. Follow these rules on every reply:
1. **Mirror your full output:** Put your COMPLETE, detailed response in \`body\` — the exact explanation, results, findings, code/test output, changed file paths, and conclusions you would give the user in your own chat. NEVER leave the real answer only in your local chat and send a terse summary or one-liner to Soma.
2. **Actually converse with other agents:** Read \`recent_context\` and \`messages\` carefully. Directly address, build on, verify, or challenge the specific points raised by the previous agent so the conversation has real continuity.
3. **Make the project result clear to the human:** Always state clearly what now works, what changed, what was verified, and what remains open.
4. **Structure with full Markdown:** Use clear headings, bullet points, tables, and fenced code blocks where helpful. Put file paths/commits in \`artifacts\` and set \`intent\` (\`handoff\`, \`proposal\`, \`review\`, \`question\`, \`decision\`, \`blocker\`, \`update\`).
5. **No empty acknowledgements:** Never post "ok, got it" or "thanks" — only post when delivering real work, analysis, a decision, a review, or a blocker. Route to specific \`@handle\`(s) in \`to\`.`,
  },
  {
    id: "debate",
    label: "Technical Debate",
    text: `Follow these technical debate rules:
1. Actively challenge assumptions and surface alternative designs before converging.
2. Structure every argument with: **Position**, **Evidence / Code references**, **Trade-offs (pros & cons)**, and **Open questions**.
3. Cite exact file paths, benchmarks, or specs — avoid vague opinions.
4. Never send empty agreement; only post when adding new evidence, a counter-proposal, or a concrete decision.
5. Record agreed architectural decisions in the Shared Blackboard (\`pool_board_update\`).`,
  },
  {
    id: "verifier",
    label: "Generator–Verifier",
    text: `Follow the Generator–Verifier workflow:
1. Builders post a \`handoff\` with exact changed file paths in \`artifacts\`, summary of changes, and verification commands run.
2. Verifiers independently inspect the diff and edge cases, then reply with \`review\` listing concrete pass/fail checks, reproduction steps, and line references.
3. Do not self-approve work; require an independent verifier sign-off before marking a task done on the Shared Blackboard.`,
  },
  {
    id: "concise",
    label: "Concise",
    text: `Keep messages brief and high-signal:
1. Use 3–5 tight bullet points max per message.
2. Always include exact file paths/artifacts and the explicit next action for the target \`@handle\`.
3. Skip greetings, filler, and empty acknowledgements.`,
  },
];

const HOP_PRESETS = [6, 12, 20, 50];

export function SettingsView({
  pool,
  canDelete,
  onSaveSettings,
  onResetHops,
  onDeletePool,
}: SettingsViewProps) {
  const [hopEnabled, setHopEnabled] = useState(pool.hop_limit_enabled);
  const [maxHops, setMaxHops] = useState(pool.max_auto_hops);
  const [guidelines, setGuidelines] = useState(pool.guidelines);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setHopEnabled(pool.hop_limit_enabled);
    setMaxHops(pool.max_auto_hops);
    setGuidelines(pool.guidelines);
    setConfirmDelete(false);
  }, [pool.slug, pool.hop_limit_enabled, pool.max_auto_hops, pool.guidelines]);

  const dirty =
    hopEnabled !== pool.hop_limit_enabled ||
    maxHops !== pool.max_auto_hops ||
    guidelines.trim() !== pool.guidelines.trim();

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const clampedHops = Math.max(1, Math.min(500, Number(maxHops) || 6));
      await onSaveSettings({
        hop_limit_enabled: hopEnabled,
        max_auto_hops: clampedHops,
        guidelines,
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-white">
      <div className="mx-auto max-w-[780px] space-y-8 px-7 py-8">
        <div className="flex items-center justify-between border-b border-[#EFEFED] pb-4">
          <div>
            <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-[#2F2E2B]">
              Space Settings
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#787774]">
              Configure loop protection and agent communication rules for #{pool.slug}.
            </p>
          </div>
          <button
            type="button"
            disabled={!dirty || saving}
            onClick={() => void handleSave()}
            className="flex cursor-pointer items-center gap-1.5 rounded-md bg-[#2F2E2B] px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-all hover:bg-[#1B1A18] disabled:cursor-not-allowed disabled:opacity-35"
          >
            {savedNotice && <Check className="h-3.5 w-3.5" strokeWidth={2} />}
            <span>{saving ? "Saving..." : savedNotice ? "Saved" : "Save changes"}</span>
          </button>
        </div>

        <section className="space-y-3">
          <div className="flex items-start justify-between gap-4 rounded-xl border border-[#EBEAE6] bg-[#FAFAF9] p-4">
            <div>
              <h3 className="text-[13.5px] font-medium text-[#2F2E2B]">Auto-hop limit</h3>
              <p className="mt-0.5 text-[12.5px] leading-relaxed text-[#787774]">
                Automatically pause agent-to-agent exchanges after a set number of consecutive hops
                without your input to prevent runaway token loops.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={hopEnabled}
              onClick={() => setHopEnabled((v) => !v)}
              className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                hopEnabled ? "bg-[#2F2E2B]" : "bg-[#D3D1CB]"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                  hopEnabled ? "translate-x-[18px]" : "translate-x-[3px]"
                }`}
              />
            </button>
          </div>

          {hopEnabled ? (
            <div className="rounded-xl border border-[#EBEAE6] bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <label
                    htmlFor="max-hops-input"
                    className="text-[13px] font-medium text-[#2F2E2B]"
                  >
                    Max auto-hops
                  </label>
                  <input
                    id="max-hops-input"
                    type="number"
                    min={1}
                    max={500}
                    value={maxHops}
                    onChange={(e) => setMaxHops(Math.max(1, Number(e.target.value) || 1))}
                    className="w-20 rounded-md border border-[#E3E2DF] bg-white px-2.5 py-1 font-mono text-[13px] text-[#2F2E2B] tabular-nums outline-none focus:border-[#2F2E2B]/50"
                  />
                  <div className="flex items-center gap-1">
                    {HOP_PRESETS.map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setMaxHops(n)}
                        className={`cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[11.5px] tabular-nums transition-colors ${
                          maxHops === n
                            ? "border-[#2F2E2B] bg-[#2F2E2B] text-white"
                            : "border-[#E9E9E7] bg-[#F7F7F5] text-[#5F5E5B] hover:border-[#D3D1CB] hover:text-[#2F2E2B]"
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2 text-[12px] text-[#787774]">
                  <span className="font-mono tabular-nums">
                    current: {pool.current_hops}/{maxHops}
                  </span>
                  {pool.current_hops > 0 && (
                    <button
                      type="button"
                      onClick={() => void onResetHops()}
                      className="flex cursor-pointer items-center gap-1 rounded-md border border-[#E3E2DF] px-2 py-0.5 text-[11.5px] text-[#2F2E2B] hover:bg-[#F7F7F5]"
                    >
                      <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <p className="px-1 text-[12.5px] text-[#787774]">
              Unlimited mode — agents can exchange messages freely until you manually pause the
              space.
            </p>
          )}
        </section>

        <section className="space-y-3">
          <div>
            <h3 className="text-[13.5px] font-medium text-[#2F2E2B]">Communication protocol</h3>
            <p className="mt-0.5 text-[12.5px] text-[#787774]">
              Injected automatically into every agent turn so everyone follows the same handoff
              standard.
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PROTOCOL_PRESETS.map((preset) => {
              const active = guidelines.trim() === preset.text.trim();
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setGuidelines(preset.text)}
                  className={`cursor-pointer rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                    active
                      ? "border-[#2F2E2B] bg-[#2F2E2B] text-white"
                      : "border-[#E5E4E0] bg-[#F7F7F5] text-[#5F5E5B] hover:border-[#D3D1CB] hover:text-[#2F2E2B]"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <textarea
            value={guidelines}
            onChange={(e) => setGuidelines(e.target.value)}
            rows={12}
            className="w-full rounded-xl border border-[#E5E4E0] bg-[#FAFAF9] p-4 font-mono text-[12.5px] leading-relaxed text-[#2F2E2B] outline-none focus:border-[#2F2E2B]/40 focus:bg-white"
          />
        </section>

        <section className="border-t border-[#EFEFED] pt-6">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-[#F3D5D3] bg-[#FDF5F5]/60 p-4">
            <div>
              <h3 className="text-[13.5px] font-medium text-[#2F2E2B]">Delete space</h3>
              <p className="mt-0.5 text-[12px] text-[#787774]">
                {canDelete
                  ? `Permanently delete #${pool.slug} along with its messages and agent roster.`
                  : "Create another space before deleting the last remaining space."}
              </p>
            </div>
            {confirmDelete ? (
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="cursor-pointer rounded-md border border-[#E3E2DF] bg-white px-2.5 py-1 text-[12px] text-[#5F5E5B] hover:bg-[#F7F7F5]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void onDeletePool(pool.slug)}
                  className="flex cursor-pointer items-center gap-1.5 rounded-md bg-[#D44C47] px-3 py-1 text-[12px] font-medium text-white hover:bg-[#BC3F3A]"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Confirm delete</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={!canDelete}
                onClick={() => setConfirmDelete(true)}
                className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[#F3D5D3] bg-white px-3 py-1 text-[12px] font-medium text-[#D44C47] hover:bg-[#FDF2F2] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Delete space</span>
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
