"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { resolveHistoryUrl } from "../../lib/socket";

interface PlayerTotal {
  player_name: string;
  total_reward_vnd: number;
  matches_played: number;
}

interface SavedResult {
  id: number;
  player_name: string;
  final_score: number;
  rank: number;
  reward_vnd: number;
}

interface SavedMatch {
  id: number;
  ended_at: string;
  duration_sec: number;
  budget_vnd: number;
  results: SavedResult[];
}

interface HistoryResponse {
  totals: PlayerTotal[];
  matches: SavedMatch[];
}

const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export default function HistoryPage() {
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(resolveHistoryUrl(), { cache: "no-store" });
      if (!response.ok) throw new Error(`History request failed (${response.status})`);
      setHistory(await response.json() as HistoryResponse);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load match history");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <main className="min-h-dvh bg-[#21080d] px-4 py-8 text-[#fff2d1] sm:px-8">
      <div className="mx-auto max-w-4xl">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.25em] text-[#e4b75e]">Tết Arena</p>
            <h1 className="mt-2 text-4xl font-black">Match history</h1>
            <p className="mt-2 text-sm text-[#efd49b]">Rewards accumulated across all saved matches.</p>
          </div>
          <nav className="flex flex-wrap gap-3 text-sm font-semibold">
            <Link href="/host/" className="rounded-xl border border-[#d8aa56] px-4 py-2">Host panel</Link>
            <Link href="/tv/" className="rounded-xl border border-[#d8aa56] px-4 py-2">TV view</Link>
          </nav>
        </header>

        <div className="mt-6 flex items-center gap-3">
          <button type="button" onClick={() => void load()} disabled={loading} className="rounded-xl border border-[#e4b75e] px-4 py-2 text-sm font-semibold disabled:opacity-45">Refresh history</button>
          {loading && <span role="status" className="text-sm text-[#efd49b]">Loading…</span>}
          {error && <span role="alert" className="text-sm text-[#ffb0a7]">{error}</span>}
        </div>

        <section className="mt-6 rounded-2xl border border-[#d8aa56]/60 bg-[#340e18] p-5 sm:p-6" aria-labelledby="totals-title">
          <h2 id="totals-title" className="text-2xl font-bold">Cumulative rewards</h2>
          <p className="mt-1 text-sm text-[#efd49b]">Totals are grouped by saved player name.</p>
          {!loading && history?.totals.length === 0 && <p className="mt-5 text-[#efd49b]">No saved rewards yet.</p>}
          {!!history?.totals.length && (
            <ol className="mt-5 space-y-2">
              {history.totals.map((player, index) => (
                <li key={player.player_name} className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-2 rounded-xl bg-[#581923] px-3 py-3 sm:grid-cols-[2rem_minmax(0,1fr)_6rem_auto]">
                  <span className="font-bold text-[#eac06c]">#{index + 1}</span>
                  <span className="truncate font-semibold" title={player.player_name}>{player.player_name}</span>
                  <span className="col-start-2 text-xs text-[#efd49b] sm:col-start-3 sm:text-sm">{player.matches_played} {player.matches_played === 1 ? "match" : "matches"}</span>
                  <span className="col-start-3 row-start-1 font-bold tabular-nums text-[#ffe39c] sm:col-start-4">{money.format(player.total_reward_vnd)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="mt-6" aria-labelledby="matches-title">
          <h2 id="matches-title" className="text-2xl font-bold">Recent matches</h2>
          {!loading && history?.matches.length === 0 && <p className="mt-4 text-[#efd49b]">No matches saved yet.</p>}
          <div className="mt-4 space-y-4">
            {history?.matches.map((match) => (
              <article key={match.id} className="rounded-2xl border border-[#d8aa56]/60 bg-[#340e18] p-5 sm:p-6">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-bold">{timestamp.format(new Date(match.ended_at))}</h3>
                  <p className="text-sm text-[#efd49b]">Prize pool {money.format(match.budget_vnd)} · {number.format(match.duration_sec)}s</p>
                </div>
                {match.results.length === 0 ? <p className="mt-4 text-sm text-[#efd49b]">No human players in this match.</p> : (
                  <ol className="mt-4 space-y-2">
                    {match.results.map((row) => (
                      <li key={row.id} className="grid grid-cols-[2rem_minmax(0,1fr)_auto] gap-x-2 rounded-lg bg-[#581923] px-3 py-2 text-sm sm:grid-cols-[2rem_minmax(0,1fr)_7rem_auto]">
                        <span className="font-bold text-[#eac06c]">#{row.rank}</span>
                        <span className="truncate font-semibold" title={row.player_name}>{row.player_name}</span>
                        <span className="col-start-2 text-xs text-[#efd49b] sm:col-start-3 sm:text-sm">Score {number.format(row.final_score)}</span>
                        <span className="col-start-3 row-start-1 font-bold tabular-nums text-[#ffe39c] sm:col-start-4">{money.format(row.reward_vnd)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </article>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
