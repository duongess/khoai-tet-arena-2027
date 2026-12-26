"use client";

import { useEffect, useRef, useState } from "react";

import { effectCountdown } from "../lib/effectTiming";
import { POWER_UP_TYPES } from "../lib/types";
import type { PlayerDTO, PowerUpType } from "../lib/types";

const RING_RADIUS = 22;
const CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const ITEM_LABELS: Record<PowerUpType, string> = {
  mushroom: "Speed Boost", magnet: "Magnet", reverse: "Reverse", skip: "Skip", totem: "Rescue Totem",
};

function ItemIcon({ item }: { item: PowerUpType }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 2.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg aria-hidden="true" viewBox="0 0 32 32" className="h-7 w-7">
      {item === "mushroom" && <path d="M19 3 8 17h7l-2 12 11-16h-7l2-10Z" {...common} />}
      {item === "magnet" && <path d="M7 5v14a9 9 0 0 0 18 0V5h-6v14a3 3 0 0 1-6 0V5H7Z" {...common} />}
      {item === "reverse" && <><path d="M25 11H6l5-5M6 21h20l-5 5" {...common} /></>}
      {item === "skip" && <><circle cx="16" cy="16" r="12" {...common} /><path d="M8 24 24 8" {...common} /></>}
      {item === "totem" && <path d="m16 3 11 8-4 14-7 4-7-4-4-14 11-8Zm0 8v11m-5-6h10" {...common} />}
    </svg>
  );
}

export interface ItemBarProps {
  player?: PlayerDTO;
  canAct: boolean;
  worldTimeMs: number;
  receivedAtMs: number;
  onUse: (item: PowerUpType) => void;
}

/** Five fixed slots. Animation reads only local time; the socket sends no frame updates. */
export default function ItemBar({ player, canAct, worldTimeMs, receivedAtMs, onUse }: ItemBarProps) {
  const [nowMs, setNowMs] = useState(receivedAtMs);
  const lastTouchUse = useRef<Partial<Record<PowerUpType, number>>>({});
  const hasTimedEffect = Boolean(player && POWER_UP_TYPES.some((item) => player.activeEffects[item]));

  useEffect(() => {
    if (!hasTimedEffect) return;
    let frameId = 0;
    const frame = (time: number) => {
      setNowMs(time);
      frameId = requestAnimationFrame(frame);
    };
    frameId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(frameId);
  }, [hasTimedEffect]);

  return (
    <div role="group" aria-label="Personal power-up inventory" className="item-bar grid grid-cols-1 gap-1 rounded-2xl border border-[#d8aa56]/70 bg-[#300b14]/90 p-1 shadow-xl backdrop-blur-sm">
      {POWER_UP_TYPES.map((item) => {
        const ready = player?.inventory[item] ?? false;
        const armed = item === "totem" && Boolean(player?.armedTotem);
        const effect = player?.activeEffects[item];
        const countdown = effect ? effectCountdown(effect, worldTimeMs, receivedAtMs, nowMs) : null;
        const active = Boolean(countdown && countdown.remainingMs > 0);
        const usable = canAct && ready && !(item === "magnet" && (player?.cells.length ?? 0) < 2) && !(item === "totem" && armed);
        const status = armed ? "armed" : active ? "active" : ready ? "ready" : "empty";
        return (
          <button
            key={item}
            type="button"
            disabled={!usable}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => {
              event.stopPropagation();
              if (event.pointerType !== "touch") return;
              if (!event.currentTarget.contains(document.elementFromPoint(event.clientX, event.clientY))) return;
              lastTouchUse.current[item] = performance.now();
              onUse(item);
            }}
            onClick={(event) => {
              event.stopPropagation();
              const last = lastTouchUse.current[item];
              if (event.detail && last !== undefined && performance.now() - last < 500) return;
              onUse(item);
            }}
            aria-label={`${ITEM_LABELS[item]}, ${status}${ready && (active || armed) ? ", ready to use" : ""}${active ? `, ${Math.ceil(countdown!.remainingMs / 1000)} seconds remaining` : ""}`}
            className={`item-slot relative flex h-14 w-14 touch-manipulation select-none flex-col items-center justify-center overflow-hidden rounded-xl border-2 bg-[#4a1825] text-[#fce9bb] transition-colors ${ready ? "border-[#ffd36d] shadow-[0_0_10px_#eab95c88]" : "border-[#8b674f]/70"} ${!ready && !active && !armed ? "opacity-45 grayscale" : ""} disabled:cursor-default`}
          >
            {active && <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 56 56">
              <circle cx="28" cy="28" r={RING_RADIUS} fill="none" stroke="#685047" strokeWidth="3" />
              <circle cx="28" cy="28" r={RING_RADIUS} fill="none" stroke="#ffe28d" strokeWidth="3" strokeLinecap="round" strokeDasharray={CIRCUMFERENCE} strokeDashoffset={CIRCUMFERENCE * (1 - countdown!.progress)} />
            </svg>}
            {ready && (active || armed) && <span aria-hidden="true" className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-[#67e8a0] shadow-[0_0_5px_#67e8a0]" />}
            <span className="relative z-10"><ItemIcon item={item} /></span>
            {active && <span aria-hidden="true" className="relative z-10 -mt-0.5 text-[10px] font-bold tabular-nums leading-none">{Math.ceil(countdown!.remainingMs / 1000)}s</span>}
            {armed && <span aria-hidden="true" className="relative z-10 -mt-0.5 text-[8px] font-black leading-none tracking-wide text-[#7ff0ba]">ARMED</span>}
            {!active && !armed && <span aria-hidden="true" className="relative z-10 text-[8px] font-bold uppercase leading-none">{item === "mushroom" ? "Boost" : item === "reverse" ? "Rev" : item === "totem" ? "Rescue" : item}</span>}
          </button>
        );
      })}
    </div>
  );
}
