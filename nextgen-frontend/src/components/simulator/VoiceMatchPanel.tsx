"use client";

import { AudioLines, CircleCheck, CircleX } from "lucide-react";

export type VoiceMatchState = "waiting" | "listening" | "checking" | "matched" | "mismatch";

const labels = {
  waiting: "Waiting for your response",
  listening: "Listening for your voice",
  checking: "Checking your words and voice",
  matched: "Voice matched",
  mismatch: "Voice did not match",
} satisfies Record<VoiceMatchState, string>;

interface Props {
  state: VoiceMatchState;
  speaking: boolean;
  score: number | null;
  threshold: number | null;
  customerName: string;
}

const percent = (value: number) => `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;

export function VoiceMatchPanel({ state, speaking, score, threshold, customerName }: Props) {
  const ResultIcon = state === "matched" ? CircleCheck : state === "mismatch" ? CircleX : AudioLines;
  const color = state === "matched" ? "var(--accent-green)" : state === "mismatch"
    ? "var(--accent-red)" : speaking ? "var(--accent-blue)" : "var(--text-secondary)";

  return (
    <aside
      aria-label="Voice match"
      className="w-full min-w-0 max-w-xs grow basis-56 rounded-2xl border p-4"
      style={{ background: "var(--bg-elevated)", borderColor: "var(--border)" }}
    >
      <header className="mb-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <AudioLines size={17} aria-hidden="true" /> Voice match
        </h3>
        <p className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
          Compared with {customerName}&rsquo;s enrolled voice
        </p>
      </header>
      {score !== null && threshold !== null && (
        <div className="mb-4 text-xs" style={{ color: "var(--text-secondary)" }}>
          <div className="relative h-2 rounded-full" style={{ background: "var(--border)" }} aria-hidden="true">
            <div className="h-2 rounded-full" style={{ width: percent(score), background: color }} />
            <div
              className="absolute -top-1 h-4 w-0.5"
              style={{ left: percent(threshold), background: "var(--text-primary)" }}
            />
          </div>
          <p className="mt-2">Similarity {score.toFixed(2)}. Needs {threshold.toFixed(2)}.</p>
        </div>
      )}
      <div
        role="status"
        className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold"
        style={{ color, borderColor: "var(--border)" }}
      >
        <ResultIcon size={16} aria-hidden="true" /> {labels[state]}
      </div>
    </aside>
  );
}
