"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Ban, Mic, ShieldAlert, Volume2 } from "lucide-react";
import { api, type BrowserVoiceTranscript, type VoiceConfirmation as Confirmation } from "@/lib/api";
import { formatAmount } from "@/lib/utils";
import { captureVoiceResponse } from "./captureVoiceResponse";
import { VoiceMatchPanel, type VoiceMatchState } from "./VoiceMatchPanel";

type CallStage = "loading" | "speaking" | "opening_mic" | "listening" | "transcribing" | "checking"
  | "matched" | "mismatch" | "submitting" | "retry" | "finished";

interface Props {
  confirmation: Confirmation;
  pendingCount: number;
  onResponse: (transcript: string) => Promise<void>;
  onCancel: () => Promise<void>;
  renderPhone: (warning: ReactNode) => ReactNode;
}

const callStatus = {
  loading: "Preparing voice warning",
  speaking: "Playing payment warning",
  opening_mic: "Waiting for microphone access",
  listening: "Microphone on. Say confirm or cancel.",
  transcribing: "Microphone audio recorded. Recognizing your words.",
  checking: "Checking your voice",
  matched: "Voice confirmed. Sending payment…",
  mismatch: "Voice did not match. Payment is still on hold.",
  submitting: "Checking your response",
  retry: "Payment still on hold",
  finished: "",
} satisfies Record<CallStage, string>;

const WAVEFORM_CHECK_MS = 650;
const MATCH_DISPLAY_MS = 1_150;

function microphoneError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") return "Microphone access was blocked. Allow it for this site, then retry.";
    if (error.name === "NotFoundError") return "No microphone was found. Connect one, then retry.";
    if (error.name === "NotReadableError") return "Couldn't open the microphone. Check the input device and retry.";
  }
  return error instanceof Error ? error.message : "Couldn't record your response. Retry the microphone.";
}

export function VoiceConfirmation({ confirmation, pendingCount, onResponse, onCancel, renderPhone }: Props) {
  const [stage, setStage] = useState<CallStage>("loading");
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [retryTarget, setRetryTarget] = useState<"warning" | "microphone">("warning");
  const [transcript, setTranscript] = useState("");
  const [speechActivity, setSpeechActivity] = useState<"idle" | "speaking" | "captured">("idle");
  const captureRef = useRef<AbortController | null>(null);
  const playbackRef = useRef<{ audio: HTMLAudioElement; url: string } | null>(null);
  const recordingRef = useRef<Blob | null>(null);
  const decisionSent = useRef(false);
  const responseRef = useRef(onResponse);
  const confirmationId = confirmation.confirmation_id;
  const demoMatch = confirmation.demo_voice_match;

  useEffect(() => {
    responseRef.current = onResponse;
  }, [onResponse]);

  const stopAudio = useCallback(() => {
    captureRef.current?.abort();
    captureRef.current = null;
    const playback = playbackRef.current;
    if (playback) {
      playbackRef.current = null;
      playback.audio.onended = playback.audio.onerror = null;
      playback.audio.pause();
      URL.revokeObjectURL(playback.url);
    }
  }, []);

  const retry = useCallback((reason: string, target: "warning" | "microphone" = "warning") => {
    setMessage(reason);
    setRetryTarget(target);
    setStage("retry");
  }, []);

  const submit = useCallback(async (action: () => Promise<void>, keepMatchVisible = false) => {
    if (decisionSent.current) return;
    decisionSent.current = true;
    stopAudio();
    if (!keepMatchVisible) setStage("submitting");
    setMessage("");
    try {
      await action();
      setStage("finished");
    } catch (error) {
      decisionSent.current = false;
      retry(error instanceof Error ? error.message : "Couldn't verify the payment. Try again.", "microphone");
    }
  }, [retry, stopAudio]);

  const handleTranscript = useCallback(({ transcript: heard, decision }: BrowserVoiceTranscript) => {
    setTranscript(heard);
    if (!heard) {
      retry("Microphone audio was recorded, but no words could be recognized. Speak clearly and retry.", "microphone");
      return;
    }
    const checkMatch = (demoMatch === "matched" && decision === "confirmed")
      || (demoMatch === "mismatch" && decision !== "denied");
    if (checkMatch) {
      setStage("checking");
    } else if (decision === "unclear") {
      retry("Say confirm or cancel. The payment is still on hold.", "microphone");
    } else {
      void submit(() => responseRef.current(heard));
    }
  }, [demoMatch, retry, submit]);

  useEffect(() => {
    if (stage === "checking") {
      const timer = window.setTimeout(() => setStage(demoMatch === "matched" ? "matched" : "mismatch"), WAVEFORM_CHECK_MS);
      return () => window.clearTimeout(timer);
    }
    if (stage === "matched") {
      const timer = window.setTimeout(() => {
        void submit(() => responseRef.current(transcript), true);
      }, MATCH_DISPLAY_MS);
      return () => window.clearTimeout(timer);
    }
  }, [stage, demoMatch, submit, transcript]);

  const listen = useCallback(() => {
    if (decisionSent.current || captureRef.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    captureRef.current = controller;
    setMessage("");
    setTranscript("");
    setSpeechActivity("idle");
    setStage("opening_mic");

    void (async () => {
      try {
        const audio = await captureVoiceResponse({
          signal,
          onReady: () => setStage("listening"),
          onSound: (active) => setSpeechActivity(active ? "speaking" : "captured"),
        });
        if (signal.aborted) return;
        if (!audio) {
          retry("No microphone signal detected. Check the selected input and retry.", "microphone");
          return;
        }
        setSpeechActivity("captured");
        setStage("transcribing");
        const result = await api.browserVoiceTranscribe(confirmationId, audio, signal);
        if (!signal.aborted) handleTranscript(result);
      } catch (error) {
        if (!signal.aborted) retry(microphoneError(error), "microphone");
      } finally {
        if (captureRef.current === controller) captureRef.current = null;
      }
    })();
  }, [confirmationId, handleTranscript, retry]);

  const playWarning = useCallback((recording: Blob) => {
    if (decisionSent.current || playbackRef.current) return;
    const url = URL.createObjectURL(recording);
    const audio = new Audio(url);
    playbackRef.current = { audio, url };

    const playbackFailed = (error?: unknown) => {
      if (playbackRef.current?.audio !== audio) return;
      stopAudio();
      retry(error instanceof DOMException && error.name === "NotAllowedError"
        ? "Your browser blocked automatic audio. Retry the warning to enable it."
        : "Couldn't play the warning audio. Retry the warning or cancel the payment.");
    };
    audio.onended = () => {
      if (playbackRef.current?.audio !== audio) return;
      stopAudio();
      listen();
    };
    audio.onerror = () => playbackFailed();
    setMessage("");
    setSpeechActivity("idle");
    setStage("speaking");
    void audio.play().catch(playbackFailed);
  }, [listen, retry, stopAudio]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void api.browserVoiceAudio(confirmationId, signal).then((recording) => {
      if (signal.aborted || decisionSent.current) return;
      recordingRef.current = recording;
      playWarning(recording);
    }).catch((error) => {
      if (!signal.aborted && !decisionSent.current) {
        retry(error instanceof Error ? error.message : "Couldn't load the Sarvam warning audio.");
      }
    });
    return () => {
      controller.abort();
      stopAudio();
    };
  }, [attempt, confirmationId, playWarning, retry, stopAudio]);

  if (stage === "finished") return renderPhone(null);

  const matchState: VoiceMatchState = stage === "listening" || stage === "transcribing" || stage === "checking"
    || stage === "matched" || stage === "mismatch" ? stage : "waiting";
  const warning = (
    <section
      className="absolute inset-0 z-20 flex flex-col gap-4 overflow-y-auto px-5 pb-5 pt-12"
      style={{ background: "var(--bg-elevated)" }}
      aria-labelledby={`payment-warning-${confirmation.confirmation_id}`}
    >
      <div className="space-y-2">
        <ShieldAlert size={30} aria-hidden="true" style={{ color: "var(--accent-red)" }} />
        <h2
          id={`payment-warning-${confirmation.confirmation_id}`}
          className="text-lg font-semibold leading-tight"
        >
          Suspicious payment
        </h2>
        <p className="text-xs" style={{ color: "var(--text-muted)" }}>
          {pendingCount > 1 ? `${pendingCount} payments on hold` : "Payment on hold"}
        </p>
      </div>
      <div className="space-y-1 rounded-xl border p-3" style={{ borderColor: "var(--border)" }}>
        <p className="text-xl font-semibold">{formatAmount(confirmation.transaction.amount)}</p>
        <p className="text-xs" style={{ color: "var(--text-muted)" }}>
          {confirmation.customer_name} to {confirmation.transaction.receiver}
        </p>
      </div>
      <p className="text-xs leading-relaxed">{confirmation.prompt}</p>
      <div
        className="flex items-center gap-2 text-xs font-semibold"
        role="status"
        style={{ color: stage === "matched" ? "var(--accent-green)" : "var(--accent-red)" }}
      >
        {stage === "speaking" && <Volume2 size={15} aria-hidden="true" />}
        {(stage === "opening_mic" || stage === "listening") && <Mic size={15} aria-hidden="true" />}
        {callStatus[stage]}
      </div>
      {transcript && (
        <p className="break-words text-xs" style={{ color: "var(--text-secondary)" }}>
          Heard &ldquo;{transcript}&rdquo;
        </p>
      )}
      {message && <p className="text-xs" role="status" style={{ color: "var(--accent-red)" }}>{message}</p>}
      <div className="mt-auto flex flex-wrap gap-2">
        {stage === "retry" && (
          <button
            type="button"
            className="btn-primary text-xs"
            onClick={() => {
              if (retryTarget === "microphone") {
                listen();
              } else if (recordingRef.current) {
                playWarning(recordingRef.current);
              } else {
                setMessage("");
                setStage("loading");
                setAttempt((previous) => previous + 1);
              }
            }}
          >
            {retryTarget === "microphone" ? "Retry microphone" : "Retry warning"}
          </button>
        )}
        <button
          type="button"
          className="btn-danger text-xs"
          disabled={stage === "checking" || stage === "matched" || stage === "submitting"}
          onClick={() => void submit(onCancel)}
        >
          <Ban size={13} /> Cancel payment
        </button>
      </div>
    </section>
  );

  return (
    <div className="flex flex-wrap items-start justify-center gap-4">
      {renderPhone(warning)}
      <VoiceMatchPanel
        state={matchState}
        speaking={stage === "listening" && speechActivity === "speaking"}
        captured={stage === "transcribing" || (stage === "listening" && speechActivity === "captured")}
        mismatch={demoMatch === "mismatch"}
        customerName={confirmation.customer_name}
      />
    </div>
  );
}
