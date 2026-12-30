import { ARENA_GUIDE } from "../lib/arenaGuide";

interface ArenaFieldGuideProps { id?: string; className?: string; plain?: boolean }

export default function ArenaFieldGuide({ id, className = "", plain = false }: ArenaFieldGuideProps) {
  return <section id={id} aria-label="Sổ tay đấu trường" className={`arena-guide ${plain ? "" : "note-card note-card--taped"} ${className}`}>
    <h2 className="note-heading text-center text-xl text-[#9A3412]">Sổ tay đấu trường</h2>
    <div className="arena-guide-grid mt-2">
      {(["pickup", "npc"] as const).map((group) => <div key={group} className={`arena-guide-group arena-guide-group--${group}`}>
        <h3 className="note-heading mb-1 text-sm text-[#526075]">{group === "pickup" ? "Vật phẩm" : "Nhân vật"}</h3>
        <ul className="arena-guide-list">
          {ARENA_GUIDE.filter((entry) => entry.group === group).map((entry) => <li key={entry.key} className="arena-guide-row">
            <svg className="arena-guide-icon" viewBox="-5 -5 50 50" aria-hidden="true">
              <circle cx="20" cy="20" r="23" fill="#fff9e9" stroke="#293347" strokeWidth="2.5" strokeDasharray="3 3" />
              {"shadowOffset" in entry && <path d={entry.path} transform={`translate(${entry.shadowOffset} ${entry.shadowOffset})`} fill="#263143" />}
              <path d={entry.path} fill={entry.color} stroke="#263143" strokeWidth="2.8" strokeLinejoin="round" />
              {"detail" in entry && <path d={entry.detail} fill="none" stroke="#263143" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />}
              {"eyes" in entry && entry.eyes && <><circle cx="15" cy="17" r="2.5" fill="#263143" /><circle cx="25" cy="17" r="2.5" fill="#263143" /></>}
              {"mark" in entry && <text x="26" y="32" fill="#263143" fontSize="15" fontWeight="bold" textAnchor="middle">{entry.mark}</text>}
            </svg>
            <span className="min-w-0"><strong className="arena-guide-name">{entry.name}{entry.key === "totem" && <span className="ml-1 text-[10px] text-[#38745D]">(bị động)</span>}</strong><small className="arena-guide-effect">{entry.effect}</small>
              {"description" in entry && <small className="arena-guide-description">{entry.description}</small>}</span>
          </li>)}
        </ul>
      </div>)}
    </div>
  </section>;
}
