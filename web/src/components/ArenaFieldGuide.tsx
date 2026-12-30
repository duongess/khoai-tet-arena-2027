import { ARENA_GUIDE_SECTIONS, guideEntry } from "../lib/arenaGuide";
import type { ArenaGuideKey } from "../lib/arenaGuide";

interface ArenaFieldGuideProps { id?: string; className?: string; plain?: boolean }

function GuideRow({ entryKey }: { entryKey: ArenaGuideKey }) {
  const entry = guideEntry(entryKey);
  return <li className="arena-guide-row">
    <svg className="arena-guide-icon" viewBox="-5 -5 50 50" aria-hidden="true">
      <circle cx="20" cy="20" r="23" fill="#fff9e9" stroke="#293347" strokeWidth="2.5" strokeDasharray="3 3" />
      {"shadowOffset" in entry && <path d={entry.path} transform={`translate(${entry.shadowOffset} ${entry.shadowOffset})`} fill="#263143" />}
      <path d={entry.path} fill={entry.color} stroke="#263143" strokeWidth={entryKey === "reverse" ? "2.1" : "2.8"} strokeLinejoin="round" />
      {"detail" in entry && <path d={entry.detail} fill="none" stroke="#263143" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />}
      {"eyes" in entry && entry.eyes && <><circle cx="15" cy="17" r="2.5" fill="#263143" /><circle cx="25" cy="17" r="2.5" fill="#263143" /></>}
      {"mark" in entry && <text x="26" y="32" fill="#263143" fontSize="15" fontWeight="bold" textAnchor="middle">{entry.mark}</text>}
    </svg>
    <span className="min-w-0"><strong className="arena-guide-name">{entry.name}{entry.key === "totem" && <span className="ml-1 text-[10px] text-[#38745D]">(bị động)</span>}</strong><small className="arena-guide-effect">{entry.effect}</small>
      {"description" in entry && <small className="arena-guide-description">{entry.description}</small>}</span>
  </li>;
}

export default function ArenaFieldGuide({ id, className = "", plain = false }: ArenaFieldGuideProps) {
  return <section id={id} aria-label="Sổ tay đấu trường" className={`arena-guide ${plain ? "" : "note-card note-card--taped"} ${className}`}>
    <h2 className="note-heading text-center text-xl text-[#9A3412]">Sổ tay đấu trường</h2>
    <div className="arena-guide-sections mt-2">
      {ARENA_GUIDE_SECTIONS.map((section) => <section key={section.key} className={`arena-guide-section arena-guide-section--${section.key}`}>
        <h3 className="note-heading mb-1 text-sm text-[#526075]">{section.title}</h3>
        {section.key === "events" ? <p className="arena-guide-surprise">
          <strong className="arena-guide-name">{section.note.name}:</strong>
          <span className="arena-guide-description">{section.note.description}</span>
        </p> : section.key === "event-box" ? <div className="arena-guide-event-parent">
          <ul className="arena-guide-list arena-guide-list--event-box"><GuideRow entryKey="event" /></ul>
          <ul className="arena-guide-list arena-guide-list--npcs" aria-label="Nhân vật từ Event Box">
            {section.entryKeys.slice(1).map((entryKey) => <GuideRow key={entryKey} entryKey={entryKey} />)}
          </ul>
        </div> : <ul className="arena-guide-list arena-guide-list--personal">
          {section.entryKeys.map((entryKey) => <GuideRow key={entryKey} entryKey={entryKey} />)}
        </ul>}
      </section>)}
    </div>
  </section>;
}
