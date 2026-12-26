"use client";

export default function SoundToggle({ muted, onToggle }: { muted: boolean; onToggle: () => void }) {
  return (
    <button type="button" aria-label={muted ? "Unmute sound" : "Mute sound"} aria-pressed={!muted}
      onClick={onToggle}
      className="min-h-10 touch-manipulation rounded-xl border border-[#BEA985]/70 bg-[#FFFCF5]/95 px-3 py-2 text-xs font-bold text-[#243247] shadow-lg">
      {muted ? "Sound off" : "Sound on"}
    </button>
  );
}
