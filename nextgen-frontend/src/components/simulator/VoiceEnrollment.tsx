"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fingerprint, Mic, Square } from "lucide-react";
import { api, type SimulatorAccount } from "@/lib/api";
import { toWav } from "./wavRecording";

const RECORD_SECONDS = 120;
const MIN_SECONDS = 60;
const enrollmentsKey = ["voiceEnrollments"];

export function VoiceEnrollment({ account }: { account: SimulatorAccount }) {
  const queryClient = useQueryClient();
  const { data, error } = useQuery({ queryKey: enrollmentsKey, queryFn: api.voiceEnrollments });
  const [consent, setConsent] = useState(false);
  const [token, setToken] = useState("");
  const [stage, setStage] = useState<"idle" | "recording" | "saving">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const recorder = recorderRef.current;
      if (recorder?.state === "recording") recorder.stop();
    };
  }, []);

  useEffect(() => {
    if (stage !== "recording") return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - started) / 1000);
      setElapsed(seconds);
      if (seconds >= RECORD_SECONDS && recorderRef.current?.state === "recording") recorderRef.current.stop();
    }, 250);
    return () => window.clearInterval(timer);
  }, [stage]);

  const enrolled = data?.accounts.find((item) => item.account_id === account.account_id);
  const problem = error instanceof Error ? error.message : data?.problem;

  const save = async (recording: Blob) => {
    setStage("saving");
    try {
      const saved = await api.voiceEnroll(account.account_id, await toWav(recording), token);
      await queryClient.invalidateQueries({ queryKey: enrollmentsKey });
      setMessage({ ok: true, text: `Voice enrolled from ${Math.round(saved.speech_seconds)} seconds of speech.` });
    } catch (failure) {
      setMessage({ ok: false, text: failure instanceof Error ? failure.message : "Couldn't enrol this voice." });
    } finally {
      setStage("idle");
    }
  };

  const start = async () => {
    setMessage(null);
    setElapsed(0);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Open the app on HTTPS or localhost to use the microphone.");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      const release = () => stream.getTracks().forEach((track) => track.stop());
      if (!mounted.current) {
        release();
        return;
      }
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = ({ data: chunk }) => {
        if (chunk.size) chunks.push(chunk);
      };
      recorder.onstop = () => {
        release();
        if (mounted.current) void save(new Blob(chunks, { type: recorder.mimeType }));
      };
      recorderRef.current = recorder;
      recorder.start();
      setStage("recording");
    } catch (failure) {
      const blocked = failure instanceof DOMException && failure.name === "NotAllowedError";
      setMessage({
        ok: false,
        text: blocked ? "Microphone access was blocked. Allow it for this site, then retry."
          : failure instanceof Error ? failure.message : "Couldn't open the microphone.",
      });
    }
  };

  return (
    <section className="card space-y-3 p-4 text-xs" aria-label="Voice enrolment">
      <div className="flex items-center gap-2">
        <Fingerprint size={14} aria-hidden="true" style={{ color: "var(--accent-green)" }} />
        <h2 style={{ fontSize: 13, fontWeight: 600 }}>Voice enrolment for {account.name}</h2>
      </div>
      <p style={{ color: enrolled ? "var(--accent-green)" : "var(--text-muted)" }}>
        {enrolled ? `Enrolled on ${new Date(enrolled.enrolled_at).toLocaleDateString()}.` : "No voice enrolled yet."}
      </p>
      {problem && <p style={{ color: "var(--accent-red)" }}>{problem}</p>}

      {stage === "recording" ? (
        <>
          <p className="leading-relaxed" style={{ color: "var(--text-secondary)" }}>
            Speak naturally in your normal voice until the timer ends. For example: say your name, describe your
            home town, your work, a normal day, a favourite meal, and count from one to fifty.
          </p>
          <p className="text-lg font-semibold" role="timer">{elapsed} / {RECORD_SECONDS} seconds</p>
          <button
            type="button"
            className="btn-primary text-xs"
            disabled={elapsed < MIN_SECONDS}
            onClick={() => recorderRef.current?.stop()}
          >
            <Square size={13} /> {elapsed < MIN_SECONDS ? `Keep speaking for ${MIN_SECONDS - elapsed}s` : "Finish early"}
          </button>
        </>
      ) : (
        <>
          <label className="flex items-start gap-2 leading-relaxed">
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
            {account.name} agrees to store an encrypted voiceprint for confirming payments.
          </label>
          <input
            type="password"
            className="input-dark w-full"
            autoComplete="off"
            aria-label="Operator token"
            placeholder="Operator token (API_SECRET_TOKEN)"
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
          <button
            type="button"
            className="btn-primary text-xs"
            disabled={!consent || !token || stage === "saving" || Boolean(problem)}
            onClick={() => void start()}
          >
            <Mic size={13} /> {stage === "saving" ? "Saving voice…" : enrolled ? "Record again" : "Record 2 minutes"}
          </button>
        </>
      )}
      {message && (
        <p role="status" style={{ color: message.ok ? "var(--accent-green)" : "var(--accent-red)" }}>{message.text}</p>
      )}
    </section>
  );
}
