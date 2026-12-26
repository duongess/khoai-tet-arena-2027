import type { MatchResult } from "../lib/types";

export interface SavedReward {
  player_name: string;
  final_score: number;
  rank: number;
  reward_vnd: number;
}

export interface ResultsModalProps {
  open: boolean;
  result: MatchResult | null;
  savedRewards?: SavedReward[] | null;
  savedBudget?: number | null;
  onClose?: () => void;
  onRematch?: () => void;
}

const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
const score = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export default function ResultsModal({ open, result, savedRewards, savedBudget, onClose, onRematch }: ResultsModalProps) {
  if (!open) return null;
  const humanRows = savedRewards?.length
    ? [...savedRewards].sort((a, b) => a.rank - b.rank).map((entry) => ({
      name: entry.player_name, score: entry.final_score, reward: entry.reward_vnd,
    }))
    : result?.standings.filter((entry) => !entry.isBot).map((entry) => ({
      name: entry.name, score: entry.score, reward: entry.giftVnd,
    })) ?? [];
  const botRows = result?.standings.filter((entry) => entry.isBot).map((entry) => ({
    name: entry.name, score: entry.score, reward: 0,
  })) ?? [];
  const rows = [...humanRows, ...botRows];
  const budget = savedBudget ?? result?.totalBudget;

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#13060a]/85 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="results-title" className="max-h-[85dvh] w-full max-w-xl overflow-y-auto rounded-3xl border-2 border-[#e4b75e] bg-[#330d16] p-5 text-[#fff2d1] shadow-2xl sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.25em] text-[#e4b75e]">Match complete</p>
            <h2 id="results-title" className="mt-1 text-3xl font-bold">Final results</h2>
          </div>
          {onClose && <button type="button" onClick={onClose} className="rounded-lg border border-[#e4b75e]/60 px-3 py-1 text-sm" aria-label="Close results">Close</button>}
        </div>
        {budget !== undefined && <p className="mt-3 text-sm text-[#efd49b]">Prize pool {money.format(budget)}</p>}
        {rows.length === 0 ? (
          <p className="mt-8 text-[#efd49b]">Waiting for final rankings and rewards…</p>
        ) : (
          <ol className="mt-6 space-y-2">
            {rows.map((row, index) => (
              <li key={`${index}-${row.name}`} className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-2 rounded-xl bg-[#581923] px-3 py-3">
                <span className="font-bold text-[#eac06c]">{index < humanRows.length ? `#${index + 1}` : "Bot"}</span>
                <span className="truncate font-semibold" title={row.name}>{row.name}</span>
                <span className="font-bold tabular-nums text-[#ffe39c]">{money.format(row.reward)}</span>
                <span className="col-start-2 col-end-4 text-xs text-[#efd49b]/80">Score {score.format(row.score)}</span>
              </li>
            ))}
          </ol>
        )}
        {onRematch && <button type="button" onClick={onRematch} className="mt-6 w-full rounded-xl bg-[#e4b75e] px-5 py-3 font-bold text-[#2b0b12]">Quick rematch · Return to lobby</button>}
      </section>
    </div>
  );
}
