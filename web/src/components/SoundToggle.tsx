"use client";

import type { Language } from "../lib/i18n";
import { tr } from "../lib/i18n";

export default function SoundToggle({ muted = false, onToggle, language = "en" }: { muted?: boolean; onToggle: () => void; language?: Language }) {
  const label = muted ? tr(language, "Bật âm thanh", "Unmute sound") : tr(language, "Tắt âm thanh", "Mute sound");
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={!muted}
      onClick={onToggle}
      className="note-button inline-flex size-10 shrink-0 touch-manipulation items-center justify-center p-2">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-6">
        <path d="M4 9h3.5L12 5.5v13L7.5 15H4z" />
        {muted ? <path d="m16 9 5 6m0-6-5 6" /> : <>
          <path d="M16 9a4 4 0 0 1 0 6" />
          <path d="M18.5 6.5a7.5 7.5 0 0 1 0 11" />
        </>}
      </svg>
    </button>
  );
}
