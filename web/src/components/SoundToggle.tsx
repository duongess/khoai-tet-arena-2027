"use client";

export default function SoundToggle({ muted, onToggle }: { muted: boolean; onToggle: () => void }) {
  return (
    <button type="button" aria-label={muted ? "Unmute sound" : "Mute sound"} aria-pressed={!muted}
      onClick={onToggle}
      className="min-h-10 touch-manipulation rounded-xl border border-[#d8aa56]/70 bg-[#300b14]/95 px-3 py-2 text-xs font-bold text-[#fff2d1] shadow-lg">
      {muted ? "Sound off" : "Sound on"}
    </button>
  );
}
