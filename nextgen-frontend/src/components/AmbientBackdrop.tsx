"use client";

import { useEffect, useRef } from "react";

const TRACE_COUNT = 19;
const FRAME_INTERVAL = 1000 / 30;
const SIGNALS = [
  { trace: 2, offset: 0.13, period: 23000 },
  { trace: 5, offset: 0.72, period: 17000 },
  { trace: 9, offset: 0.32, period: 20000 },
  { trace: 13, offset: 0.56, period: 26000 },
  { trace: 16, offset: 0.83, period: 21000 },
];

export function AmbientBackdrop({ variant }: { variant: "landing" | "dashboard" }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas?.parentElement) return;

    const container = canvas.parentElement;
    const context = canvas.getContext("2d");
    const artwork = document.createElement("canvas");
    const artworkContext = artwork.getContext("2d");
    if (!context || !artworkContext) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let width = 0;
    let height = 0;
    let signalColor = "";
    let elapsed = 0;
    let lastFrame: number | null = null;
    let frame = 0;
    let inView = false;
    let pointerX = 0;
    let pointerY = 0;
    let shiftX = 0;
    let shiftY = 0;

    // Use the same curve for each trace and its moving signals.
    function tracePoint(trace: number, progress: number) {
      const start = width < 760 ? 0.06 : variant === "landing" ? 0.29 : 0.36;
      const depth = trace / (TRACE_COUNT - 1);
      const sweep = Math.sin((progress * 1.38 + 0.1) * Math.PI);

      return {
        x: width * (start + (1.08 - start) * progress),
        y: height * (0.53 - progress * 0.36 + sweep * 0.17 + (depth - 0.5) * (0.17 + progress * 0.61)),
      };
    }

    const paint = () => {
      if (!width || !height) return;

      context.clearRect(0, 0, width, height);
      context.drawImage(artwork, shiftX, shiftY, width, height);
      context.save();
      context.translate(shiftX, shiftY);
      context.fillStyle = signalColor;

      for (const { trace, offset, period } of SIGNALS) {
        const progress = (elapsed / period + offset) % 1;
        const opacity = Math.sin(progress * Math.PI);

        for (let tail = 4; tail >= 0; tail -= 1) {
          const point = tracePoint(trace, progress - tail * 0.009);
          context.globalAlpha = opacity * (1 - tail / 5) * 0.88;
          context.beginPath();
          context.arc(point.x, point.y, 2.15 - tail * 0.32, 0, Math.PI * 2);
          context.fill();
        }
      }

      context.restore();
    };

    // Cache the line art between resizes and palette changes.
    const refreshArtwork = () => {
      if (!width || !height) return;

      const style = getComputedStyle(canvas);
      const lineColor = style.getPropertyValue("--ambient-line").trim();
      signalColor = style.getPropertyValue("--ambient-signal").trim();
      artworkContext.clearRect(0, 0, width, height);
      artworkContext.strokeStyle = lineColor;
      artworkContext.fillStyle = lineColor;

      for (let trace = 0; trace < TRACE_COUNT; trace += 1) {
        const start = tracePoint(trace, 0);
        const major = trace % 4 === 1;
        artworkContext.globalAlpha = major ? 0.52 : 0.29;
        artworkContext.lineWidth = major ? 1.1 : 0.75;
        artworkContext.beginPath();
        artworkContext.moveTo(start.x, start.y);

        for (let step = 1; step <= 40; step += 1) {
          const point = tracePoint(trace, step / 40);
          artworkContext.lineTo(point.x, point.y);
        }

        artworkContext.stroke();
        if (!major) continue;

        const marker = tracePoint(trace, 0.4 + trace * 0.021);
        artworkContext.globalAlpha = 0.66;
        artworkContext.fillRect(marker.x - 1, marker.y - 1, 2, 2);
      }

      paint();
    };

    function tick(timestamp: number) {
      if (lastFrame === null || timestamp - lastFrame >= FRAME_INTERVAL - 1) {
        elapsed += lastFrame === null ? 0 : Math.min(timestamp - lastFrame, 64);
        lastFrame = timestamp;
        shiftX += (pointerX - shiftX) * 0.12;
        shiftY += (pointerY - shiftY) * 0.12;
        paint();
      }

      frame = requestAnimationFrame(tick);
    }

    function resetPointer() {
      pointerX = 0;
      pointerY = 0;
    }

    function syncMotion() {
      if (inView && !document.hidden && !reducedMotion.matches) {
        if (!frame) frame = requestAnimationFrame(tick);
        return;
      }

      cancelAnimationFrame(frame);
      frame = 0;
      lastFrame = null;
      resetPointer();

      if (reducedMotion.matches) {
        elapsed = 0;
        shiftX = 0;
        shiftY = 0;
        paint();
      }
    }

    const move = (event: PointerEvent) => {
      if (!width || !height || reducedMotion.matches || event.pointerType !== "mouse") return;

      const bounds = canvas.getBoundingClientRect();
      const x = (event.clientX - bounds.left) / width;
      const y = (event.clientY - bounds.top) / height;

      if (x < 0 || x > 1 || y < 0 || y > 1) {
        resetPointer();
        return;
      }

      pointerX = (x - 0.5) * 24;
      pointerY = (y - 0.5) * 16;
    };

    const sizeObserver = new ResizeObserver(([entry]) => {
      ({ width, height } = entry.contentRect);
      if (!width || !height) return;

      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = artwork.width = Math.ceil(width * ratio);
      canvas.height = artwork.height = Math.ceil(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      artworkContext.setTransform(ratio, 0, 0, ratio, 0, 0);
      refreshArtwork();
    });
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      syncMotion();
    });
    const themeObserver = new MutationObserver(refreshArtwork);

    sizeObserver.observe(canvas);
    visibilityObserver.observe(canvas);
    themeObserver.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    container.addEventListener("pointermove", move, { passive: true });
    container.addEventListener("pointerleave", resetPointer);
    document.addEventListener("visibilitychange", syncMotion);
    reducedMotion.addEventListener("change", syncMotion);

    return () => {
      cancelAnimationFrame(frame);
      sizeObserver.disconnect();
      visibilityObserver.disconnect();
      themeObserver.disconnect();
      container.removeEventListener("pointermove", move);
      container.removeEventListener("pointerleave", resetPointer);
      document.removeEventListener("visibilitychange", syncMotion);
      reducedMotion.removeEventListener("change", syncMotion);
    };
  }, [variant]);

  return (
    <canvas ref={canvasRef} className={`ambient-backdrop ambient-backdrop--${variant}`} aria-hidden="true" />
  );
}
