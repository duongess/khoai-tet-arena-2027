"use client";

export default function SoundToggle({ muted, onToggle }: { muted: boolean; onToggle: () => void }) {
  return (
    <button type="button" aria-label={muted ? "Unmute sound" : "Mute sound"} aria-pressed={!muted}
      onClick={onToggle}
      className="note-button min-h-10 touch-manipulation px-3 py-2">
      {muted ? "Sound off" : "Sound on"}
    </button>
  );
}
