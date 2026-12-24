"use client";

import { useRef, useState } from "react";
import type { PointerEvent } from "react";

export interface JoystickProps {
  onChange: (x: number, y: number) => void;
  disabled?: boolean;
}

const REACH = 56;
const CENTER = 88;

/** The base moves to the finger's first touch within this compact control area. */
export default function Joystick({ onChange, disabled = false }: JoystickProps) {
  const activePointer = useRef<number | null>(null);
  const origin = useRef({ x: CENTER, y: CENTER });
  const [view, setView] = useState({ x: CENTER, y: CENTER, dx: 0, dy: 0 });

  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || activePointer.current !== event.pointerId) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const dx = event.clientX - bounds.left - origin.current.x;
    const dy = event.clientY - bounds.top - origin.current.y;
    const length = Math.hypot(dx, dy);
    const scale = length > REACH ? REACH / length : 1;
    const nextX = dx * scale;
    const nextY = dy * scale;
    setView({ ...origin.current, dx: nextX, dy: nextY });
    onChange(nextX / REACH, nextY / REACH);
  };

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || activePointer.current !== null) return;
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    origin.current = {
      x: Math.min(bounds.width - REACH, Math.max(REACH, event.clientX - bounds.left)),
      y: Math.min(bounds.height - REACH, Math.max(REACH, event.clientY - bounds.top)),
    };
    activePointer.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    move(event);
  };

  const stop = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointer.current !== event.pointerId) return;
    activePointer.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setView({ x: CENTER, y: CENTER, dx: 0, dy: 0 });
    onChange(0, 0);
  };

  return (
    <div
      role="group"
      aria-label="Movement joystick"
      aria-disabled={disabled}
      className={`relative h-44 w-44 select-none rounded-full ${disabled ? "opacity-45" : ""}`}
      style={{ touchAction: "none" }}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
    >
      <div
        className="pointer-events-none absolute h-32 w-32 rounded-full border-2 border-[#dfb65c]/80 bg-[#3c1017]/80 shadow-lg"
        style={{ left: view.x - 64, top: view.y - 64 }}
      />
      <div
        className="pointer-events-none absolute h-14 w-14 rounded-full border-2 border-[#fff0bd] bg-[#ad2b33] shadow-md"
        style={{ left: view.x + view.dx - 28, top: view.y + view.dy - 28 }}
      />
      <span className="sr-only">Drag to move. Release to stop.</span>
    </div>
  );
}
