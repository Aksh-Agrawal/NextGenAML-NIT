"use client";

import { useEffect, useRef } from "react";

type Point = { x: number; y: number };
type Vertex = Point & { strength: number; proximity: number };

const ROWS = 18;
const COLUMNS = 33;

function drawTerrain(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  pointer: Point | null,
  colors: { lines: string; nodes: string },
) {
  const span = width * (width < 640 ? 1 : 0.76);
  const tiltX = pointer ? (pointer.x / width - 0.5) * 24 : 0;
  const tiltY = pointer ? Math.max(-12, Math.min(12, (pointer.y / height - 0.5) * 24)) : 0;
  const terrain = Array.from({ length: ROWS }, (_, row) => {
    const depth = row / (ROWS - 1);

    return Array.from({ length: COLUMNS }, (_, column): Vertex => {
      const across = column / (COLUMNS - 1);
      const ridge = Math.exp(-((across - 0.62) ** 2 * 40 + (depth - 0.36) ** 2 * 14));
      const wave = Math.sin(across * 14 + depth * 7) * Math.cos(depth * 6);
      const x = width * 0.67 + span * ((across - 0.5) * (0.62 + depth * 0.54) + depth * 0.25) + tiltX;
      const y = height * (0.04 + depth * 0.83 - across * 0.18 - ridge * 0.24 + wave * 0.045) + tiltY;
      const strength = Math.sin(Math.PI * across) * Math.sin(Math.PI * (0.12 + depth * 0.88));
      const proximity = pointer ? Math.max(0, 1 - Math.hypot(x - pointer.x, y - pointer.y) / 140) : 0;

      return { x, y, strength, proximity };
    });
  });

  function connect(from: Vertex, to: Vertex, opacity: number) {
    context.globalAlpha = (opacity + from.proximity * 0.52) * from.strength;
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
  }

  context.clearRect(0, 0, width, height);
  context.strokeStyle = colors.lines;
  context.fillStyle = colors.nodes;
  context.lineWidth = 1;

  terrain.forEach((row, rowIndex) => {
    row.forEach((point, column) => {
      const horizontal = row[column + 1];
      const vertical = terrain[rowIndex + 1]?.[column];
      if (horizontal) connect(point, horizontal, rowIndex % 4 === 0 ? 0.43 : 0.26);
      if (vertical && column % 2 === 0) connect(point, vertical, 0.18);

      if ((rowIndex * 7 + column * 11) % 19 === 0) {
        context.globalAlpha = (0.52 + point.proximity * 0.48) * point.strength;
        context.beginPath();
        context.arc(point.x, point.y, 1.4 + point.proximity * 2.1, 0, Math.PI * 2);
        context.fill();

        if (point.proximity > 0.4) {
          context.globalAlpha *= 0.55;
          context.beginPath();
          context.arc(point.x, point.y, 5 + point.proximity * 6, 0, Math.PI * 2);
          context.stroke();
        }
      }
    });
  });

  context.globalAlpha = 1;
}

export function DashboardBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = canvas?.parentElement;
    const context = canvas?.getContext("2d");
    if (!canvas || !container || !context) return;

    const root = document.documentElement;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let pointer: Point | null = null;
    let frame = 0;
    let width = 0;
    let height = 0;
    let colors = readColors();

    function readColors() {
      const style = getComputedStyle(canvas!);
      return {
        lines: style.getPropertyValue("--terrain-line").trim(),
        nodes: style.getPropertyValue("--terrain-node").trim(),
      };
    }

    function queueDraw() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (width && height) drawTerrain(context!, width, height, pointer, colors);
      });
    }

    function resize() {
      const { width: nextWidth, height: nextHeight } = canvas!.getBoundingClientRect();
      width = nextWidth;
      height = nextHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas!.width = Math.round(width * ratio);
      canvas!.height = Math.round(height * ratio);
      context!.setTransform(ratio, 0, 0, ratio, 0, 0);
      queueDraw();
    }

    function move(event: PointerEvent) {
      if (reducedMotion.matches || event.pointerType === "touch") return;
      const bounds = canvas!.getBoundingClientRect();
      const y = event.clientY - bounds.top;
      if (y < 0 || y > height) {
        resetPointer();
        return;
      }
      pointer = { x: event.clientX - bounds.left, y };
      queueDraw();
    }

    function resetPointer() {
      if (!pointer) return;
      pointer = null;
      queueDraw();
    }

    const sizeObserver = new ResizeObserver(resize);
    const themeObserver = new MutationObserver(() => {
      colors = readColors();
      queueDraw();
    });

    sizeObserver.observe(canvas);
    themeObserver.observe(root, { attributeFilter: ["data-theme"] });
    container.addEventListener("pointermove", move);
    container.addEventListener("pointerleave", resetPointer);
    reducedMotion.addEventListener("change", resetPointer);

    return () => {
      cancelAnimationFrame(frame);
      sizeObserver.disconnect();
      themeObserver.disconnect();
      container.removeEventListener("pointermove", move);
      container.removeEventListener("pointerleave", resetPointer);
      reducedMotion.removeEventListener("change", resetPointer);
    };
  }, []);

  return <canvas ref={canvasRef} className="dashboard-backdrop" aria-hidden="true" />;
}
