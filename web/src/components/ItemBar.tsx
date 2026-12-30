"use client";

import { useEffect, useRef, useState } from "react";

import { effectCountdown } from "../lib/effectTiming";
import { guideEntry } from "../lib/arenaGuide";
import { itemSlotAction } from "../lib/itemSlot";
import type { Language } from "../lib/i18n";
import { tr } from "../lib/i18n";
import { POWER_UP_TYPES } from "../lib/types";
import type { PlayerDTO, PowerUpType } from "../lib/types";

const RING_RADIUS = 22;
const CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const ITEM_LABELS: Record<PowerUpType, string> = {
  mushroom: "Red Mushroom", magnet: "Magnet", skip: "Skip", reverse: "Reverse", shooting_star: "Shooting Star",
};

function ItemIcon({ item }: { item: PowerUpType }) {
  const guide = guideEntry(item);
  return (
    <svg aria-hidden="true" viewBox="0 0 40 40" className="h-7 w-7">
      {"shadowOffset" in guide && <path d={guide.path} transform={`translate(${guide.shadowOffset} ${guide.shadowOffset})`} fill="#263143" />}
      <path d={guide.path} fill={guide.color} stroke="#263143" strokeWidth={item === "reverse" ? "2.1" : "2.3"} strokeLinejoin="round" />
      {"detail" in guide && <path d={guide.detail} fill="none" stroke="#263143" strokeWidth="2.4" strokeLinecap="round" />}
    </svg>
  );
}

export interface ItemBarProps {
  player?: PlayerDTO;
  canAct: boolean;
  worldTimeMs: number;
  receivedAtMs: number;
  onUse: (item: PowerUpType) => void;
  language?: Language;
}

/** Five fixed slots. Animation reads only local time; the socket sends no frame updates. */
export default function ItemBar({ player, canAct, worldTimeMs, receivedAtMs, onUse, language = "en" }: ItemBarProps) {
  const [nowMs, setNowMs] = useState(receivedAtMs);
  const lastTouchUse = useRef<Partial<Record<PowerUpType, number>>>({});
  const hasTimedEffect = Boolean(player && (POWER_UP_TYPES.some((item) => player.activeEffects[item]) || player.activeEffects.vortex));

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
    <div role="group" aria-label={tr(language, "Vật phẩm cá nhân", "Personal power-up inventory")} className="item-bar note-panel grid grid-cols-1 gap-1 p-1">
      {POWER_UP_TYPES.map((item) => {
        const ready = player?.inventory[item] ?? false;
        const flying = item === "shooting_star" && Boolean(player?.starFlying);
        const effect = item === "shooting_star" ? player?.activeEffects.vortex : player?.activeEffects[item];
        const countdown = effect ? effectCountdown(effect, worldTimeMs, receivedAtMs, nowMs) : null;
        const active = Boolean(countdown && countdown.remainingMs > 0);
        const action = itemSlotAction(player, item, active, canAct);
        const usable = action !== null;
        const status = flying ? tr(language, "đang bay, chạm để hạ cánh", "flying, tap to land") :
          active ? tr(language, "đang dùng, chạm để hủy", "active, tap to cancel") :
            ready ? tr(language, "sẵn sàng dùng", "ready to use") : tr(language, "trống", "empty");
        return (
          <button
            key={item}
            type="button"
            disabled={!usable}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => {
              event.stopPropagation();
              if (!usable) return;
              if (event.pointerType !== "touch") return;
              if (!event.currentTarget.contains(document.elementFromPoint(event.clientX, event.clientY))) return;
              lastTouchUse.current[item] = performance.now();
              onUse(item);
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (!usable) return;
              const last = lastTouchUse.current[item];
              if (event.detail && last !== undefined && performance.now() - last < 500) return;
              onUse(item);
            }}
            aria-label={`${ITEM_LABELS[item]}, ${status}${ready && active ? tr(language, ", có vật phẩm mới", ", ready to use") : ""}${active ? tr(language, `, còn ${Math.ceil(countdown!.remainingMs / 1000)} giây`, `, ${Math.ceil(countdown!.remainingMs / 1000)} seconds remaining`) : ""}`}
            className={`item-slot relative flex h-14 w-14 touch-manipulation select-none flex-col items-center justify-center overflow-hidden border-2 bg-[#F7EFDF] text-[#243247] transition-colors ${active || flying ? "border-[#D07A19] bg-[#FFF3C6] shadow-[2px_2px_0_#24324744]" : ready ? "border-[#A64222] shadow-[2px_2px_0_#24324744]" : "border-[#415069]"} ${!ready && !active && !flying ? "opacity-45 grayscale" : ""} ${flying ? "animate-pulse" : ""} disabled:cursor-default`}
          >
            {active && <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 56 56">
              <circle cx="28" cy="28" r={RING_RADIUS} fill="none" stroke="#C8B899" strokeWidth="3" />
              <circle cx="28" cy="28" r={RING_RADIUS} fill="none" stroke="#B45309" strokeWidth="3" strokeLinecap="round" strokeDasharray={CIRCUMFERENCE} strokeDashoffset={CIRCUMFERENCE * (1 - countdown!.progress)} />
            </svg>}
            {ready && active && <span aria-hidden="true" className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-[#20936A] shadow-[0_0_5px_#20936A]" />}
            <span className="relative z-10"><ItemIcon item={item} /></span>
            {flying && <span aria-hidden="true" className="relative z-10 -mt-0.5 text-[8px] font-black leading-none text-[#A64222]">{tr(language, "HẠ", "LAND")}</span>}
            {!flying && active && <span aria-hidden="true" className="note-numeric relative z-10 -mt-0.5 text-[10px] font-bold leading-none">{Math.ceil(countdown!.remainingMs / 1000)}s {tr(language, "HỦY", "OFF")}</span>}
            {!flying && !active && <span aria-hidden="true" className="relative z-10 text-[8px] font-bold uppercase leading-none">{item === "mushroom" ? tr(language, "Nấm", "Red") : item === "reverse" ? tr(language, "Đảo", "Rev") : item === "shooting_star" ? tr(language, "Sao", "Star") : item}</span>}
          </button>
        );
      })}
    </div>
  );
}
