"use client";

import { useEffect, useRef } from "react";

type Confetti = {
  x: number; y: number; vx: number; vy: number;
  age: number; life: number; size: number; spin: number;
  color: string; diamond: boolean;
};

const INKS = ["#B4232F", "#D48A22", "#17628F", "#16765A", "#8A4F9A"];

/** A short, bounded ink-and-paper burst around the TV's top standings. */
export default function TvCelebration() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let width = 0;
    let height = 0;
    let frameId = 0;
    let startedAt = 0;
    let previousTime = 0;
    let nextBurst = 0;
    const pieces: Confetti[] = [];

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };

    const burst = () => {
      const x = width * (width >= 640 ? 0.79 : 0.75);
      const y = height * (width >= 640 ? 0.31 : 0.63);
      for (let index = 0; index < 24; index += 1) {
        const angle = (index / 24) * Math.PI * 2 + Math.random() * 0.18;
        const speed = 75 + Math.random() * 135;
        pieces.push({
          x: x + (Math.random() - 0.5) * 70,
          y: y + (Math.random() - 0.5) * 80,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 20,
          age: 0,
          life: 0.9 + Math.random() * 0.65,
          size: 3 + Math.random() * 5,
          spin: Math.random() * Math.PI * 2,
          color: INKS[index % INKS.length],
          diamond: index % 3 === 0,
        });
      }
      if (pieces.length > 144) pieces.splice(0, pieces.length - 144);
    };

    const frame = (time: number) => {
      if (!startedAt) startedAt = time;
      const elapsed = time - startedAt;
      const dt = Math.min((time - (previousTime || time)) / 1000, 0.05);
      previousTime = time;
      if (elapsed < 2700 && elapsed >= nextBurst) {
        burst();
        nextBurst += 430;
      }
      context.clearRect(0, 0, width, height);
      context.lineCap = "round";
      let live = 0;
      for (const piece of pieces) {
        piece.age += dt;
        if (piece.age >= piece.life) continue;
        piece.x += piece.vx * dt;
        piece.y += piece.vy * dt;
        piece.vy += 85 * dt;
        piece.spin += dt * 3;
        const dx = Math.cos(piece.spin) * piece.size;
        const dy = Math.sin(piece.spin) * piece.size;
        context.globalAlpha = 1 - piece.age / piece.life;
        context.strokeStyle = piece.color;
        context.lineWidth = 2;
        context.beginPath();
        context.moveTo(piece.x - dx, piece.y - dy);
        context.lineTo(piece.x + dx, piece.y + dy);
        if (piece.diamond) {
          context.moveTo(piece.x - dy, piece.y + dx);
          context.lineTo(piece.x + dy, piece.y - dx);
        }
        context.stroke();
        pieces[live++] = piece;
      }
      pieces.length = live;
      context.globalAlpha = 1;
      if (elapsed < 5000 || pieces.length) frameId = window.requestAnimationFrame(frame);
    };

    resize();
    window.addEventListener("resize", resize);
    frameId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("resize", resize);
      pieces.length = 0;
      context.clearRect(0, 0, width, height);
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-40 h-full w-full" />;
}
