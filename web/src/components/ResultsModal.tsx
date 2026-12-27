import type { MatchResult } from "../lib/types";
import type { ReactNode } from "react";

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
  sessionId?: string | null;
  soundControl?: ReactNode;
  onClose?: () => void;
  onRematch?: () => void;
}

const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
const score = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export default function ResultsModal({ open, result, savedRewards, savedBudget, sessionId, soundControl, onClose, onRematch }: ResultsModalProps) {
  if (!open) return null;
  const personal = result?.standings.find((entry) => entry.sessionId === sessionId);
  const humanRows = savedRewards?.length
    ? [...savedRewards].sort((a, b) => a.rank - b.rank).map((entry) => ({
      name: entry.player_name, score: entry.final_score, reward: entry.reward_vnd,
    }))
    : result?.standings.filter((entry) => !entry.isBot).map((entry) => ({
      name: entry.name, score: entry.score, reward: entry.rewardVnd,
    })) ?? [];
  const botRows = result?.standings.filter((entry) => entry.isBot).map((entry) => ({
    name: entry.name, score: entry.score, reward: entry.rewardVnd,
  })) ?? [];
  const rows = [...humanRows, ...botRows];
  const budget = savedBudget ?? result?.totalBudget;

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#4A3D2B]/35 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="results-title" className="max-h-[85dvh] w-full max-w-xl overflow-y-auto rounded-3xl border-2 border-[#B45309] bg-[#FFFCF5] p-5 text-[#243247] shadow-2xl sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.25em] text-[#B45309]">Match complete</p>
            <h2 id="results-title" className="mt-1 text-3xl font-bold">Final results</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {soundControl}
            {onClose && <button type="button" onClick={onClose} className="rounded-lg border border-[#B45309]/60 px-3 py-1 text-sm" aria-label="Close results">Close</button>}
          </div>
        </div>
        {sessionId && <div className="mt-5 rounded-2xl border border-[#B45309]/40 bg-[#FFF2D6] p-4 text-center">
          <p className="text-sm font-bold uppercase tracking-wider text-[#9A3412]">Your reward</p>
          <p className="mt-1 text-3xl font-black tabular-nums">{personal ? money.format(personal.rewardVnd) : "Waiting…"}</p>
          {personal?.wish && <p className="mt-3 text-base font-semibold leading-relaxed">{personal.wish}</p>}
        </div>}
        {budget !== undefined && <p className="mt-3 text-sm text-[#526075]">Prize pool {money.format(budget)}</p>}
        {rows.length === 0 ? (
          <p className="mt-8 text-[#526075]">Waiting for final rankings and rewards…</p>
        ) : (
          <ol className="mt-6 space-y-2">
            {rows.map((row, index) => (
              <li key={`${index}-${row.name}`} className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-2 rounded-xl bg-[#F2E9DA] px-3 py-3">
                <span className="font-bold text-[#9A3412]">{index < humanRows.length ? `#${index + 1}` : "Bot"}</span>
                <span className="truncate font-semibold" title={row.name}>{row.name}</span>
                <span className="font-bold tabular-nums text-[#92521B]">{money.format(row.reward)}</span>
                <span className="col-start-2 col-end-4 text-xs text-[#526075]">Final score {score.format(row.score)} · Reward {money.format(row.reward)}</span>
              </li>
            ))}
          </ol>
        )}
        {onRematch && <button type="button" onClick={onRematch} className="mt-6 w-full rounded-xl bg-[#B45309] px-5 py-3 font-bold text-[#FFFFFF]">Quick rematch · Return to lobby</button>}
      </section>
    </div>
  );
}
