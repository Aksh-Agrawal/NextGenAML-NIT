const RESPONSE_WINDOW_MS = 12_000;
const SPEECH_LEVEL = 0.015;
const MIN_SPEECH_MS = 140;
const END_OF_SPEECH_MS = 1_300;
const recordingTypes = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"];

interface CaptureOptions {
  signal: AbortSignal;
  onReady: () => void;
  onSound: (active: boolean) => void;
}

export async function captureVoiceResponse({ signal, onReady, onSound }: CaptureOptions): Promise<Blob | null> {
  if (!window.isSecureContext) throw new Error("Open the simulator on HTTPS or localhost to use the microphone.");
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new Error("This browser can't record microphone audio. Open the simulator in Chrome or Edge.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  let recorder: MediaRecorder | undefined;
  let context: AudioContext | undefined;
  let frame: number | undefined;
  let deadline: number | undefined;
  let abort: (() => void) | undefined;

  try {
    signal.throwIfAborted();
    const mimeType = recordingTypes.find((type) => MediaRecorder.isTypeSupported(type));
    const capture = new MediaRecorder(stream, { mimeType });
    recorder = capture;

    return await new Promise<Blob | null>((resolve, reject) => {
      const chunks: Blob[] = [];
      let measuredAudio = false;
      let hasSignal = false;
      let speechStart: number | undefined;
      let lastSpeech: number | undefined;
      let soundActive = false;

      const stop = () => {
        if (capture.state === "recording") capture.stop();
      };
      abort = () => reject(signal.reason);
      capture.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data);
      };
      capture.onerror = () => reject(new Error("Couldn't record your microphone. Retry the microphone."));
      capture.onstop = () => {
        if (chunks.length === 0 || (measuredAudio && !hasSignal)) {
          resolve(null);
        } else {
          resolve(new Blob(chunks, { type: capture.mimeType || chunks[0].type }));
        }
      };

      signal.addEventListener("abort", abort, { once: true });
      capture.start();
      onReady();
      deadline = window.setTimeout(stop, RESPONSE_WINDOW_MS);

      // The meter helps end the clip after a response. The recorder also works if Web Audio is suspended.
      if (typeof AudioContext === "undefined") return;
      try {
        context = new AudioContext();
        const audioContext = context;
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 1024;
        const input = audioContext.createMediaStreamSource(stream);
        input.connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        const monitor = (now: number) => {
          if (capture.state !== "recording") return;
          if (audioContext.state === "running") {
            analyser.getFloatTimeDomainData(samples);
            const level = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
            measuredAudio = true;
            hasSignal ||= level > 0.002;

            if (level >= SPEECH_LEVEL) {
              speechStart ??= now;
              if (now - speechStart >= MIN_SPEECH_MS) lastSpeech = now;
            } else {
              speechStart = undefined;
            }
            const active = lastSpeech !== undefined && now - lastSpeech < 220;
            if (active !== soundActive) {
              soundActive = active;
              onSound(active);
            }
            if (lastSpeech !== undefined && now - lastSpeech >= END_OF_SPEECH_MS) {
              stop();
              return;
            }
          }
          frame = window.requestAnimationFrame(monitor);
        };
        void audioContext.resume().catch(() => {});
        frame = window.requestAnimationFrame(monitor);
      } catch {
        // An unavailable meter leaves the full response window active.
      }
    });
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
    window.clearTimeout(deadline);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    if (recorder) {
      recorder.ondataavailable = recorder.onerror = recorder.onstop = null;
      if (recorder.state === "recording") recorder.stop();
    }
    stream.getTracks().forEach((track) => track.stop());
    if (context) void context.close().catch(() => {});
  }
}
