import type { MatchResult, PlayerDTO } from "../lib/types";

export interface LeaderboardProps {
  players: PlayerDTO[];
  limit?: number;
  result?: MatchResult | null;
}

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });

export default function Leaderboard({ players, result, limit = Number.POSITIVE_INFINITY }: LeaderboardProps) {
  const rewards = new Map(result?.standings.map((entry) => [entry.sessionId, entry.rewardVnd]) ?? []);
  const ranked = [...players]
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name) || a.sessionId.localeCompare(b.sessionId))
    .slice(0, limit);

  return (
    <section className="max-h-[65dvh] overflow-y-auto rounded-2xl border border-[#BEA985]/60 bg-[#FFFCF5]/95 p-4 text-[#243247] shadow-xl" aria-label="Leaderboard">
      <h2 className="mb-3 text-sm font-bold uppercase tracking-[0.2em] text-[#9A3412]">Leaderboard</h2>
      {ranked.length === 0 ? (
        <p className="text-sm text-[#526075]">Waiting for players</p>
      ) : (
        <ol className="space-y-1 text-sm">
          {ranked.map((player, index) => (
            <li key={player.sessionId} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-2 rounded-lg bg-[#F2E9DA] px-2 py-2">
              <span className="font-bold text-[#9A3412]">{index + 1}</span>
              <span className="truncate" title={player.name}>{player.name}</span>
              <span className="font-semibold tabular-nums">{number.format(player.score)}</span>
              <span className="col-start-2 col-end-4 text-xs text-[#526075]" title="Minimum score after PvP loss: half of peak mass">
                Reward {money.format(rewards.get(player.sessionId) ?? 0)} · Floor {number.format(Math.floor(player.maxMass / 2))}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
