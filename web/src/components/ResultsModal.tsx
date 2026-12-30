import type { MatchResult } from "../lib/types";
import type { ReactNode } from "react";
import type { Language } from "../lib/i18n";
import { tr } from "../lib/i18n";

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
  language?: Language;
}

const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
const score = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export default function ResultsModal({ open, result, savedRewards, savedBudget, sessionId, soundControl, onClose, onRematch, language = "en" }: ResultsModalProps) {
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
      <section role="dialog" aria-modal="true" aria-labelledby="results-title" className="note-card note-card--taped player-scroll-card results-scroll-card w-full max-w-xl overflow-y-auto p-5 sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="note-label text-[#B45309]">{tr(language, "Trận đã kết thúc", "Match complete")}</p>
            <h2 id="results-title" className="note-heading mt-1 text-4xl">{tr(language, "Kết quả chung cuộc", "Final results")}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {soundControl}
            {onClose && <button type="button" onClick={onClose} className="note-button px-3 py-1" aria-label={tr(language, "Đóng kết quả", "Close results")}>{tr(language, "Đóng", "Close")}</button>}
          </div>
        </div>
        {sessionId && <div className="note-panel mt-5 bg-[#FFF2D6] p-4 text-center">
          <p className="note-label text-[#9A3412]">{tr(language, "Phần thưởng của bạn", "Your reward")}</p>
          <p className="note-numeric mt-1 text-3xl font-black">{personal ? money.format(personal.rewardVnd) : tr(language, "Đang chờ…", "Waiting…")}</p>
          {personal?.wish && <p className="note-wish mt-3">{personal.wish}</p>}
        </div>}
        {budget !== undefined && <p className="note-readable mt-3 text-sm text-[#526075]">{tr(language, "Quỹ thưởng", "Prize pool")} {money.format(budget)}</p>}
        {rows.length === 0 ? (
          <p className="mt-8 text-[#526075]">{tr(language, "Đang chờ xếp hạng và phần thưởng…", "Waiting for final rankings and rewards…")}</p>
        ) : (
          <ol className="mt-6 space-y-2">
            {rows.map((row, index) => (
              <li key={`${index}-${row.name}`} className="note-row grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-2 px-3 py-3">
                <span className="note-numeric font-bold text-[#9A3412]">{index < humanRows.length ? `#${index + 1}` : "Bot"}</span>
                <span className="truncate font-semibold" title={row.name}>{row.name}</span>
                <span className="note-numeric font-bold text-[#92521B]">{money.format(row.reward)}</span>
                <span className="note-readable col-start-2 col-end-4 text-sm text-[#526075]">{tr(language, "Điểm chung cuộc", "Final score")} {score.format(row.score)} · {tr(language, "Thưởng", "Reward")} {money.format(row.reward)}</span>
              </li>
            ))}
          </ol>
        )}
        {onRematch && <button type="button" onClick={onRematch} className="note-button note-button--primary mt-6 w-full px-5 py-3">{tr(language, "Chơi lại · Về sảnh chờ", "Quick rematch · Return to lobby")}</button>}
      </section>
    </div>
  );
}
