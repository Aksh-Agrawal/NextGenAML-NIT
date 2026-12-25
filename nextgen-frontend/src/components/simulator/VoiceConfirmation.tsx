"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Ban, Mic, ShieldAlert, Volume2 } from "lucide-react";
import { api, type LiveEnvelope, type VoiceConfirmation as Confirmation, type VoiceVerifyResult } from "@/lib/api";
import { formatAmount } from "@/lib/utils";
import { captureVoiceResponse } from "./captureVoiceResponse";
import { VoiceMatchPanel, type VoiceMatchState } from "./VoiceMatchPanel";
import { toWav } from "./wavRecording";

type CallStage = "loading" | "speaking" | "opening_mic" | "listening" | "checking"
  | "matched" | "mismatch" | "submitting" | "retry" | "finished";

interface Props {
  confirmation: Confirmation;
  pendingCount: number;
  onDecided: (envelope: LiveEnvelope) => Promise<void>;
  onCancel: () => Promise<void>;
  /** Keeps this panel open while the server decides, even after the live feed reports the result. */
  onChecking: (checking: boolean) => void;
  renderPhone: (warning: ReactNode) => ReactNode;
}

const callStatus = {
  loading: "Preparing voice warning",
  speaking: "Playing payment warning",
  opening_mic: "Waiting for microphone access",
  listening: "Microphone on. Read the sentence, or say cancel.",
  checking: "Checking your words and voice",
  matched: "Voice matched. Payment sent.",
  mismatch: "Voice did not match.",
  submitting: "Cancelling payment",
  retry: "Payment still on hold",
  finished: "",
} satisfies Record<CallStage, string>;

const RESULT_DISPLAY_MS = 1_800;

function microphoneError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") return "Microphone access was blocked. Allow it for this site, then retry.";
    if (error.name === "NotFoundError") return "No microphone was found. Connect one, then retry.";
    if (error.name === "NotReadableError") return "Couldn't open the microphone. Check the input device and retry.";
  }
  return error instanceof Error ? error.message : "Couldn't record your response. Retry the microphone.";
}

export function VoiceConfirmation({ confirmation, pendingCount, onDecided, onCancel, onChecking, renderPhone }: Props) {
  const [stage, setStage] = useState<CallStage>("loading");
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [retryTarget, setRetryTarget] = useState<"warning" | "microphone">("warning");
  const [phrase, setPhrase] = useState("");
  const [result, setResult] = useState<VoiceVerifyResult | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const captureRef = useRef<AbortController | null>(null);
  const playbackRef = useRef<{ audio: HTMLAudioElement; url: string } | null>(null);
  const recordingRef = useRef<Blob | null>(null);
  const decisionSent = useRef(false);
  const decidedRef = useRef(onDecided);
  const checkingRef = useRef(onChecking);
  const confirmationId = confirmation.confirmation_id;

  useEffect(() => {
    decidedRef.current = onDecided;
    checkingRef.current = onChecking;
  }, [onChecking, onDecided]);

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

  const cancel = useCallback(async () => {
    if (decisionSent.current) return;
    decisionSent.current = true;
    stopAudio();
    setStage("submitting");
    setMessage("");
    try {
      await onCancel();
      setStage("finished");
    } catch (error) {
      decisionSent.current = false;
      retry(error instanceof Error ? error.message : "Couldn't cancel the payment. Try again.", "microphone");
    }
  }, [onCancel, retry, stopAudio]);

  const handleResult = useCallback((checked: VoiceVerifyResult) => {
    setResult(checked);
    const { envelope } = checked;
    if (!envelope) {
      checkingRef.current(false);
      retry(checked.message, "microphone");
      return;
    }
    // The server has already decided. Show the result briefly, then update the page.
    decisionSent.current = true;
    const matched = checked.status === "approved";
    const mismatched = checked.status === "stopped" && checked.score !== null && checked.score < checked.threshold;
    if (matched || mismatched) {
      setMessage(matched ? "" : checked.message);
      setStage(matched ? "matched" : "mismatch");
    }
    window.setTimeout(() => void decidedRef.current(envelope), matched || mismatched ? RESULT_DISPLAY_MS : 0);
  }, [retry]);

  const listen = useCallback(() => {
    if (decisionSent.current || captureRef.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    captureRef.current = controller;
    setMessage("");
    setPhrase("");
    setResult(null);
    setSpeaking(false);
    setStage("opening_mic");

    void (async () => {
      try {
        const challenge = await api.voiceChallenge(confirmationId, signal);
        if (signal.aborted) return;
        setPhrase(challenge.phrase);
        const audio = await captureVoiceResponse({
          signal,
          onReady: () => setStage("listening"),
          onSound: setSpeaking,
        });
        if (signal.aborted) return;
        if (!audio) {
          retry("No microphone signal detected. Check the selected input and retry.", "microphone");
          return;
        }
        setSpeaking(false);
        setStage("checking");
        const wav = await toWav(audio);
        if (signal.aborted) return;
        // Once sent, the check is not aborted: the server may already have moved the money.
        checkingRef.current(true);
        handleResult(await api.voiceVerify(confirmationId, wav));
      } catch (error) {
        checkingRef.current(false);
        if (!signal.aborted) retry(microphoneError(error), "microphone");
      } finally {
        if (captureRef.current === controller) captureRef.current = null;
      }
    })();
  }, [confirmationId, handleResult, retry]);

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

  const matchState: VoiceMatchState = stage === "listening" || stage === "checking"
    || stage === "matched" || stage === "mismatch" ? stage
    : result?.status === "mismatch" ? "mismatch" : "waiting";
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
          {confirmation.flagged ? "Suspicious payment" : "Verify your payment"}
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
      {phrase && (stage === "opening_mic" || stage === "listening") && (
        <p className="rounded-xl border p-3 text-sm font-semibold leading-relaxed" style={{ borderColor: "var(--accent-blue)" }}>
          {phrase}
        </p>
      )}
      {result?.transcript && (
        <p className="break-words text-xs" style={{ color: "var(--text-secondary)" }}>
          Heard &ldquo;{result.transcript}&rdquo;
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
          disabled={stage === "checking" || stage === "matched" || stage === "mismatch" || stage === "submitting"}
          onClick={() => void cancel()}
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
        speaking={stage === "listening" && speaking}
        score={result?.score ?? null}
        threshold={result?.threshold ?? null}
        customerName={confirmation.customer_name}
      />
    </div>
  );
}
