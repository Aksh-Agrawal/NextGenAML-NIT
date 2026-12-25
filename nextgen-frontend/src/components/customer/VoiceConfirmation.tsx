"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Payment } from "@/lib/api";
import { formatPaise } from "@/lib/utils";
import { captureVoiceResponse } from "./captureVoiceResponse";
import { microphoneError, toWav } from "./wavRecording";

type Stage = "loading" | "speaking" | "opening_mic" | "listening" | "checking" | "cancelling" | "retry";

const STATUS = {
  loading: "Preparing the spoken instructions",
  speaking: "Listen to the instructions",
  opening_mic: "Waiting for your microphone",
  listening: "Read this sentence aloud, or say cancel",
  checking: "Checking your words and voice",
  cancelling: "Cancelling the payment",
  retry: "The payment is still waiting for your voice",
} satisfies Record<Stage, string>;

interface Props {
  payment: Payment;
  onDecided: (payment: Payment) => void;
  /** A step was refused, so the payment may have expired or changed elsewhere. */
  onProblem: () => void;
}

/** Plays the instructions, records the one-time sentence and sends it. Only the server decides. */
export function VoiceConfirmation({ payment, onDecided, onProblem }: Props) {
  const [stage, setStage] = useState<Stage>("loading");
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [retryTarget, setRetryTarget] = useState<"instructions" | "microphone">("instructions");
  const [phrase, setPhrase] = useState("");
  const [heard, setHeard] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const captureRef = useRef<AbortController | null>(null);
  const playbackRef = useRef<{ audio: HTMLAudioElement; url: string } | null>(null);
  const callbacks = useRef({ onDecided, onProblem });
  const id = payment.transaction_id;

  useEffect(() => {
    callbacks.current = { onDecided, onProblem };
  }, [onDecided, onProblem]);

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

  const retry = useCallback((reason: string, target: "instructions" | "microphone") => {
    setMessage(reason);
    setRetryTarget(target);
    setStage("retry");
  }, []);

  const cancel = async () => {
    stopAudio();
    setStage("cancelling");
    setMessage("");
    try {
      onDecided(await api.cancelPayment(id));
    } catch (error) {
      retry((error as Error).message, "microphone");
      onProblem();
    }
  };

  const listen = useCallback(async () => {
    if (captureRef.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    captureRef.current = controller;
    setMessage("");
    setPhrase("");
    setHeard("");
    setSpeaking(false);
    setStage("opening_mic");
    try {
      const challenge = await api.voiceChallenge(id, signal);
      if (signal.aborted) return;
      setPhrase(challenge.phrase.replace(/ (?=\d)/g, "\u00a0"));  // keeps the code on one line
      const audio = await captureVoiceResponse({ signal, onReady: () => setStage("listening"), onSound: setSpeaking });
      if (signal.aborted) return;
      if (!audio) return retry("We couldn't hear you. Check your microphone, then try again.", "microphone");
      setStage("checking");
      const wav = await toWav(audio);
      if (signal.aborted) return;
      // Once sent, the check is not aborted: the server may already have moved the money.
      const result = await api.voiceVerify(id, wav);
      setHeard(result.transcript);
      if (result.payment) callbacks.current.onDecided(result.payment);
      else retry(result.message, "microphone");
    } catch (error) {
      if (signal.aborted) return;
      retry(microphoneError(error), "microphone");
      callbacks.current.onProblem();
    } finally {
      if (captureRef.current === controller) captureRef.current = null;
    }
  }, [id, retry]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setStage("loading");
    setMessage("");
    void (async () => {
      try {
        const recording = await api.paymentAudio(id, signal);
        if (signal.aborted) return;
        const url = URL.createObjectURL(recording);
        const audio = new Audio(url);
        playbackRef.current = { audio, url };
        audio.onended = () => {
          stopAudio();
          void listen();
        };
        audio.onerror = () => {
          stopAudio();
          retry("Couldn't play the instructions. Try again.", "instructions");
        };
        setStage("speaking");
        await audio.play();
      } catch (error) {
        if (signal.aborted) return;
        stopAudio();
        retry(error instanceof DOMException && error.name === "NotAllowedError"
          ? "Your browser needs a tap before it can play sound."
          : (error as Error).message, "instructions");
        callbacks.current.onProblem();
      }
    })();
    return () => {
      controller.abort();
      stopAudio();
    };
  }, [attempt, id, listen, retry, stopAudio]);

  const showPhrase = phrase && (stage === "opening_mic" || stage === "listening");
  return (
    <section className="customer-panel voice-check" aria-label="Voice confirmation">
      <p className="voice-payment"><strong>{formatPaise(payment.amount_paise)}</strong> to {payment.counterparty.name}</p>
      <p role="status" className="voice-status">{STATUS[stage]}</p>
      {showPhrase && <p className="voice-phrase">{phrase}</p>}
      {stage === "listening" && <div className="voice-dot" data-speaking={speaking} aria-hidden="true" />}
      {heard && <p>We heard &ldquo;{heard}&rdquo;</p>}
      {message && <p role="alert" className="form-error">{message}</p>}
      {stage === "retry" && (
        <button type="button" className="customer-button"
          onClick={() => (retryTarget === "microphone" ? void listen() : setAttempt((previous) => previous + 1))}>
          {retryTarget === "microphone" ? "Try again" : "Play the instructions"}
        </button>
      )}
      <button type="button" className="quiet-button" disabled={stage === "checking" || stage === "cancelling"}
        onClick={() => void cancel()}>
        Cancel payment
      </button>
    </section>
  );
}
