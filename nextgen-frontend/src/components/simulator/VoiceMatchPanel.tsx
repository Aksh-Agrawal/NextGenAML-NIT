"use client";

import { motion, useReducedMotion } from "framer-motion";
import { AudioLines, CircleCheck, CircleX } from "lucide-react";

export type VoiceMatchState = "waiting" | "listening" | "transcribing" | "checking" | "matched" | "mismatch";

const referenceWave = "M0 44 L18 44 25 40 31 49 39 32 47 60 55 23 63 68 72 15 81 72 89 26 97 56 105 35 113 51 122 27 130 62 139 18 148 67 157 29 165 54 173 37 181 49 189 41 197 46 205 44 224 44";
const mismatchedWave = "M0 44 L17 44 25 37 34 57 42 25 50 65 58 33 66 50 75 39 84 53 93 18 102 69 110 23 118 60 127 33 135 51 143 39 151 55 160 22 168 66 176 27 184 58 192 32 200 51 209 44 224 44";

const labels = {
  waiting: "Waiting for your response",
  listening: "Listening for your voice",
  transcribing: "Recognizing your words",
  checking: "Comparing waveforms",
  matched: "Voice confirmed",
  mismatch: "Voice did not match",
} satisfies Record<VoiceMatchState, string>;

interface Props {
  state: VoiceMatchState;
  speaking: boolean;
  captured: boolean;
  mismatch: boolean;
  customerName: string;
}

export function VoiceMatchPanel({ state, speaking, captured, mismatch, customerName }: Props) {
  const reduceMotion = useReducedMotion();
  const ResultIcon = state === "matched" ? CircleCheck : state === "mismatch" ? CircleX : AudioLines;
  const finished = state === "matched" || state === "mismatch";
  const showResponse = speaking || captured || finished || state === "checking";
  const resultColor = state === "matched" ? "var(--accent-green)" : state === "mismatch"
    ? "var(--accent-red)" : "var(--text-secondary)";
  const responseColor = finished ? resultColor : "var(--accent-blue)";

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
          Simulated verification for {customerName}
        </p>
      </header>
      <div className="rounded-xl border px-3 py-2" style={{ borderColor: "var(--border)" }}>
        <svg viewBox="0 0 224 88" className="block h-24 w-full overflow-visible" aria-hidden="true">
          <path d="M0 22 H224 M0 44 H224 M0 66 H224" stroke="var(--border)" />
          <path d={referenceWave} fill="none" stroke="var(--text-muted)" strokeWidth={2.5} opacity={0.65} />
          {showResponse && (
            <motion.path
              d={mismatch ? mismatchedWave : referenceWave}
              fill="none"
              stroke={responseColor}
              strokeWidth={1.8}
              strokeLinejoin="round"
              strokeLinecap="round"
              style={{ transformOrigin: "center" }}
              initial={reduceMotion ? false : { opacity: 0, pathLength: 0 }}
              animate={{ opacity: 1, pathLength: 1, scaleY: speaking && !reduceMotion ? [0.78, 1.12, 0.91, 0.78] : 1 }}
              transition={{ duration: 0.27, scaleY: speaking && !reduceMotion
                ? { duration: 0.78, repeat: Infinity, ease: "easeInOut" }
                : { duration: reduceMotion ? 0 : 0.25 } }}
            />
          )}
        </svg>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px]" style={{ color: "var(--text-secondary)" }}>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-3" style={{ background: "var(--text-muted)" }} /> Reference
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-3" style={{ background: responseColor }} /> Your voice
        </span>
      </div>
      <div role="status" className="mt-4" style={{ color: resultColor }}>
        <motion.div
          key={state}
          className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold"
          style={{ borderColor: finished ? resultColor : "var(--border)" }}
          initial={finished && !reduceMotion ? { opacity: 0, scale: 0.94 } : false}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: reduceMotion ? 0 : 0.28 }}
        >
          <ResultIcon size={16} aria-hidden="true" /> {labels[state]}
        </motion.div>
      </div>
    </aside>
  );
}
