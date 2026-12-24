import type { PlayerDTO } from "../lib/types";

export interface LeaderboardProps {
  players: PlayerDTO[];
  limit?: number;
}

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export default function Leaderboard({ players, limit = 10 }: LeaderboardProps) {
  const ranked = [...players]
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name) || a.sessionId.localeCompare(b.sessionId))
    .slice(0, limit);

  return (
    <section className="rounded-2xl border border-[#d8aa56]/60 bg-[#260b12]/95 p-4 text-[#fff2d1] shadow-xl" aria-label="Leaderboard">
      <h2 className="mb-3 text-sm font-bold uppercase tracking-[0.2em] text-[#eac06c]">Leaderboard</h2>
      {ranked.length === 0 ? (
        <p className="text-sm text-[#f3dba7]/70">Waiting for players</p>
      ) : (
        <ol className="space-y-1 text-sm">
          {ranked.map((player, index) => (
            <li key={player.sessionId} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-2 rounded-lg bg-white/5 px-2 py-2">
              <span className="font-bold text-[#eac06c]">{index + 1}</span>
              <span className="truncate" title={player.name}>{player.name}</span>
              <span className="font-semibold tabular-nums">{number.format(player.score)}</span>
              <span className="col-start-2 col-end-4 text-xs text-[#efd49b]/75" title="Minimum score after PvP loss: half of peak mass">
                Floor {number.format(Math.floor(player.maxMass / 2))}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
