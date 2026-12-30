import { ARENA_GUIDE_SECTIONS, guideEntry } from "../lib/arenaGuide";
import type { ArenaGuideKey } from "../lib/arenaGuide";
import type { Language } from "../lib/i18n";
import { tr } from "../lib/i18n";

interface ArenaFieldGuideProps { id?: string; className?: string; plain?: boolean; language?: Language }

const ENGLISH_GUIDE: Record<ArenaGuideKey, { effect: string; description: string }> = {
  mushroom: { effect: "Grow for 40 seconds", description: "Makes your cells larger for 40 seconds. After Reverse, it shrinks them for the full 40 seconds, even if Reverse ends. Tap again to cancel early." },
  magnet: { effect: "Merge for 40 seconds", description: "Merges your cells into one for up to 40 seconds. On expiry or another tap, restores their original count and mass ratios. After Reverse, it splits mass evenly right away; even one cell becomes two." },
  skip: { effect: "Pass through everything", description: "Become a ghost and pass through cells, food, items, and NPCs without interacting. Tap again or activate Reverse to cancel Skip." },
  reverse: { effect: "Reverse effects for 10 seconds", description: "For up to 10 seconds, changes Red Mushroom, Magnet, and Shooting Star effects; it also cancels Skip. Tap again to cancel Reverse. Eating and being eaten work as usual." },
  shooting_star: { effect: "Fly, then blast", description: "Fly fast and intangible while losing mass along the way. Tap again or hit a wall to land and push nearby players and food away. After Reverse, create a vortex that pulls items and rival cells; tap again to cancel it." },
  totem: { effect: "Equips when collected", description: "A passive item that arms on pickup and appears in the HUD. It saves you from a final knockout, respawns you with a short shield, and keeps your score floor at half your peak mass." },
  event: { effect: "Meet an NPC or event", description: "Picking up an Event Box triggers a random encounter right away: usually one of the four NPCs below, with an occasional surprise event warning." },
  ghost: { effect: "Steals from Chomper", description: "Hunts a rival Chomper, defeats one, and carries its collected mass back to its owner. Without a target, it circles its owner." },
  chain_chomp: { effect: "320-unit blast", description: "Targets the largest cell and flashes a short warning. Its 320-unit blast removes up to 200 mass at the center, fading toward the edge for nearby cells. Scores keep the half-peak-mass floor." },
  koopa_shell: { effect: "Knocks off up to 15% mass", description: "Launches in its owner's direction and bounces off walls. Hits knock off up to 15% mass as food, destroy tiny cells, and may split surviving cells on hard impact. Normal Magnet prevents splitting; the owner is safe for the first 0.5 seconds." },
  pacman: { effect: "Keeps eating until recalled", description: "Keeps collecting food within 640 units of its spawn point. It returns to merge its haul only when its owner recalls it. A rival Lantern Ghost can defeat it and steal what it carries." },
};

function GuideRow({ entryKey, language }: { entryKey: ArenaGuideKey; language: Language }) {
  const entry = guideEntry(entryKey);
  const english = ENGLISH_GUIDE[entryKey];
  return <li className="arena-guide-row">
    <svg className="arena-guide-icon" viewBox="-5 -5 50 50" aria-hidden="true">
      <circle cx="20" cy="20" r="23" fill="#fff9e9" stroke="#293347" strokeWidth="2.5" strokeDasharray="3 3" />
      {"shadowOffset" in entry && <path d={entry.path} transform={`translate(${entry.shadowOffset} ${entry.shadowOffset})`} fill="#263143" />}
      <path d={entry.path} fill={entry.color} stroke="#263143" strokeWidth={entryKey === "reverse" ? "2.1" : "2.8"} strokeLinejoin="round" />
      {"detail" in entry && <path d={entry.detail} fill="none" stroke="#263143" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />}
      {"eyes" in entry && entry.eyes && <><circle cx="15" cy="17" r="2.5" fill="#263143" /><circle cx="25" cy="17" r="2.5" fill="#263143" /></>}
      {"mark" in entry && <text x="26" y="32" fill="#263143" fontSize="15" fontWeight="bold" textAnchor="middle">{entry.mark}</text>}
    </svg>
    <span className="min-w-0"><strong className="arena-guide-name">{entry.name}{entry.key === "totem" && <span className="ml-1 text-[10px] text-[#38745D]">{tr(language, "(bị động)", "(passive)")}</span>}</strong><small className="arena-guide-effect">{tr(language, entry.effect, english.effect)}</small>
      {"description" in entry && <small className="arena-guide-description">{tr(language, entry.description, english.description)}</small>}</span>
  </li>;
}

export default function ArenaFieldGuide({ id, className = "", plain = false, language = "vi" }: ArenaFieldGuideProps) {
  const title = tr(language, "Sổ tay đấu trường", "Arena field guide");
  return <section id={id} aria-label={title} className={`arena-guide ${plain ? "" : "note-card note-card--taped"} ${className}`}>
    <h2 className="note-heading text-center text-xl text-[#9A3412]">{title}</h2>
    <div className="arena-guide-sections mt-2">
      {ARENA_GUIDE_SECTIONS.map((section) => <section key={section.key} className={`arena-guide-section arena-guide-section--${section.key}`}>
        <h3 className="note-heading mb-1 text-sm text-[#526075]">{tr(language, section.title, section.key === "personal" ? "Personal items" : section.key === "events" ? "Surprise events" : "Event Box")}</h3>
        {section.key === "events" ? <p className="arena-guide-surprise">
          <strong className="arena-guide-name">{tr(language, section.note.name, "Surprise event")}:</strong>
          <span className="arena-guide-description">{tr(language, section.note.description, "An unexpected event may appear in the arena. Watch for the announcement and the on-screen arrow.")}</span>
        </p> : section.key === "event-box" ? <div className="arena-guide-event-parent">
          <ul className="arena-guide-list arena-guide-list--event-box"><GuideRow entryKey="event" language={language} /></ul>
          <ul className="arena-guide-list arena-guide-list--npcs" aria-label={tr(language, "Nhân vật từ Event Box", "Event Box NPCs")}>
            {section.entryKeys.slice(1).map((entryKey) => <GuideRow key={entryKey} entryKey={entryKey} language={language} />)}
          </ul>
        </div> : <ul className="arena-guide-list arena-guide-list--personal">
          {section.entryKeys.map((entryKey) => <GuideRow key={entryKey} entryKey={entryKey} language={language} />)}
        </ul>}
      </section>)}
    </div>
  </section>;
}
