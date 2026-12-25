"use client";

import { useEffect, useRef, useState } from "react";
import { microphoneError, toWav } from "./wavRecording";
import { ApiError } from "@/lib/api";

const RECORD_SECONDS = 120;
const MIN_SECONDS = 60;
const HEARD_LEVEL = 0.01;

type Stage = "idle" | "checking" | "recording" | "saving";
interface Microphone { stream: MediaStream; stop: () => void }

/** Listens to the microphone and reports its level (0 to 1) ten times a second. */
async function openMicrophone(onLevel: (level: number) => void): Promise<Microphone> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Open the app on HTTPS or localhost to use the microphone.");
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 8192;  // longer than the 100 ms between readings, so no sound is missed
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const timer = window.setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    onLevel(Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length));
  }, 100);
  return {
    stream,
    stop: () => {
      window.clearInterval(timer);
      stream.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => {});
    },
  };
}

interface Props {
  send: (recording: Blob) => Promise<unknown>;
  onEnrolled: () => void;
  /** False while the page still needs something else first. */
  ready?: boolean;
}

export function VoiceEnrollment({ send, onEnrolled, ready = true }: Props) {
  const [consent, setConsent] = useState(false);
  const [stage, setStage] = useState<Stage>("idle");
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const [unsent, setUnsent] = useState<Blob | null>(null);
  const microphone = useRef<Microphone | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const mounted = useRef(true);

  const closeMicrophone = () => {
    microphone.current?.stop();
    microphone.current = null;
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (recorder.current?.state === "recording") recorder.current.stop();
      closeMicrophone();
    };
  }, []);

  useEffect(() => {
    if (stage !== "recording") return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - started) / 1000);
      setElapsed(Math.min(seconds, RECORD_SECONDS));
      if (seconds >= RECORD_SECONDS && recorder.current?.state === "recording") recorder.current.stop();
    }, 250);
    return () => window.clearInterval(timer);
  }, [stage]);

  const checkMicrophone = async () => {
    setError("");
    setUnsent(null);
    setHeard(false);
    setLevel(0);
    setStage("checking");
    try {
      const opened = await openMicrophone((current) => {
        setLevel(current);
        if (current > HEARD_LEVEL) setHeard(true);
      });
      if (!mounted.current) {
        opened.stop();
        return;
      }
      microphone.current = opened;
    } catch (failure) {
      setError(microphoneError(failure));
      setStage("idle");
    }
  };

  const save = async (recording: Blob) => {
    setStage("saving");
    setError("");
    setUnsent(null);
    try {
      await send(await toWav(recording));
      onEnrolled();
    } catch (failure) {
      const status = failure instanceof ApiError ? failure.status : 0;
      if (status === 409) {  // an earlier try was saved, but its answer never arrived
        onEnrolled();
        return;
      }
      setError(failure instanceof Error ? failure.message : "Couldn't save your voice. Try again.");
      // The server refused this recording only on 422. Otherwise it is still good to send.
      if (status !== 422) setUnsent(recording);
      setStage("idle");
    }
  };

  const record = () => {
    if (!microphone.current) return;
    try {
      const active = new MediaRecorder(microphone.current.stream);
      const chunks: Blob[] = [];
      active.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data);
      };
      active.onstop = () => {
        closeMicrophone();
        if (mounted.current) void save(new Blob(chunks, { type: active.mimeType }));
      };
      active.start();
      recorder.current = active;
      setElapsed(0);
      setStage("recording");
    } catch (failure) {
      closeMicrophone();
      setError(microphoneError(failure));
      setStage("idle");
    }
  };

  const percent = Math.round(Math.min(level / 0.2, 1) * 100);
  const meter = (
    <div className="mic-level" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={percent}>
      <div style={{ width: `${percent}%` }} />
    </div>
  );

  if (stage === "recording") {
    return (
      <section className="customer-panel" aria-label="Recording">
        <p className="record-time" role="timer">
          {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")} <span>of 2:00</span>
        </p>
        {meter}
        <p>Keep talking in your normal voice. You could describe:</p>
        <ul>
          <li>your morning, from waking up to leaving home</li>
          <li>how you cook your favourite meal</li>
          <li>a film or match you enjoyed</li>
          <li>the numbers from one to fifty</li>
        </ul>
        <button type="button" className="customer-button" disabled={elapsed < MIN_SECONDS}
          onClick={() => recorder.current?.stop()}>
          {elapsed < MIN_SECONDS ? `You can finish in ${MIN_SECONDS - elapsed}s` : "Finish now"}
        </button>
      </section>
    );
  }

  if (stage === "checking") {
    return (
      <section className="customer-panel" aria-label="Microphone check">
        <h2>Say a few words</h2>
        {meter}
        <p role="status">
          {heard ? "We can hear you. Find a quiet place, because only you should speak."
            : "If the bar doesn't move, check that the right microphone is connected."}
        </p>
        <button type="button" className="customer-button" disabled={!heard} onClick={record}>Start 2-minute recording</button>
      </section>
    );
  }

  if (stage === "saving") {
    return <section className="customer-panel"><p role="status">Checking your recording. This can take a few seconds.</p></section>;
  }

  return (
    <section className="customer-panel">
      {error && <p role="alert" className="form-error">{error}</p>}
      {unsent && (
        <button type="button" className="customer-button" onClick={() => void save(unsent)}>Send the same recording again</button>
      )}
      <label className="consent">
        <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
        I agree to storing my voiceprint and using it to confirm my payments.
      </label>
      <button type="button" className={unsent ? "quiet-button" : "customer-button"} disabled={!consent || !ready}
        onClick={() => void checkMicrophone()}>
        {error ? "Record again" : "Check my microphone"}
      </button>
    </section>
  );
}
