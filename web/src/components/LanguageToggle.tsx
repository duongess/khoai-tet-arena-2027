import type { Language } from "../lib/i18n";

export default function LanguageToggle({ language, onChange }: {
  language: Language;
  onChange: (next: Language) => void;
}) {
  const next = language === "vi" ? "en" : "vi";
  const label = language === "vi" ? "Chuyển sang tiếng Anh" : "Switch to Vietnamese";
  return <button type="button" aria-label={label} title={label} onClick={() => onChange(next)}
    className="note-button inline-flex min-h-10 shrink-0 touch-manipulation items-center gap-1 px-2.5 text-xs font-bold tracking-wide">
    <span aria-hidden="true" className={language === "vi" ? "text-[#9A3412] underline" : "text-[#526075]"}>VI</span>
    <span aria-hidden="true" className="text-[#526075]">/</span>
    <span aria-hidden="true" className={language === "en" ? "text-[#9A3412] underline" : "text-[#526075]"}>EN</span>
  </button>;
}
