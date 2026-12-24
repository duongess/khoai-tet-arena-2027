"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import ArenaCanvas from "../../components/ArenaCanvas";
import Leaderboard from "../../components/Leaderboard";
import ResultsModal from "../../components/ResultsModal";
import type { SavedReward } from "../../components/ResultsModal";
import { resolveWebSocketUrl, SocketClient } from "../../lib/socket";
import type { SocketStatus } from "../../lib/socket";
import type { GameSnapshot, MatchResult } from "../../lib/types";

const HUD_UPDATE_MS = 100;

interface HistoryMatch {
  budget_vnd: number;
  ended_at: string;
  results: SavedReward[];
}

function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return String(Math.floor(whole / 60)).padStart(2, "0") + ":" + String(whole % 60).padStart(2, "0");
}

function historyUrl(): string {
  const url = new URL(resolveWebSocketUrl());
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  url.pathname = "/api/history";
  url.search = "";
  return url.toString();
}

export default function TvPage() {
  const [status, setStatus] = useState<SocketStatus>("disconnected");
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [result, setResult] = useState<MatchResult | null>(null);
  const [savedRewards, setSavedRewards] = useState<SavedReward[] | null>(null);
  const [savedBudget, setSavedBudget] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [map, setMap] = useState({ w: 2400, h: 1600 });
  const [error, setError] = useState("");
  const phaseRef = useRef<GameSnapshot["phase"] | null>(null);
  const snapshotRef = useRef<GameSnapshot | null>(null);
  const lastHudUpdateRef = useRef(0);
  const endedAtRef = useRef<number | null>(null);

  useEffect(() => {
    phaseRef.current = null;
    snapshotRef.current = null;
    lastHudUpdateRef.current = 0;
    const client = new SocketClient({
      role: "tv", onStatusChange: setStatus,
      onMessage: (message) => {
        if (message.type === "joined") {
          setMap({ w: message.mapW, h: message.mapH });
          setError("");
        } else if (message.type === "state") {
          const previousPhase = phaseRef.current;
          if (message.phase === "playing" && previousPhase !== "playing") {
            setResult(null);
            setSavedRewards(null);
            setSavedBudget(null);
            setDismissed(false);
            endedAtRef.current = null;
          }
          if (message.phase === "ended" && previousPhase !== "ended") {
            endedAtRef.current = previousPhase === "playing" ? Date.now() : null;
            setDismissed(false);
          }
          phaseRef.current = message.phase;
          snapshotRef.current = message;
          const now = performance.now();
          if (message.phase !== previousPhase || now - lastHudUpdateRef.current >= HUD_UPDATE_MS) {
            lastHudUpdateRef.current = now;
            setSnapshot(message);
          }
        } else if (message.type === "results") {
          setResult(message);
        } else if (message.type === "error") {
          setError(message.message);
        }
      },
    });
    client.join();
    return () => client.disconnect();
  }, []);

  const phase = snapshot?.phase;
  useEffect(() => {
    if (phase !== "ended") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const poll = async () => {
      attempts += 1;
      try {
        const response = await fetch(historyUrl(), { cache: "no-store" });
        if (response.ok) {
          const history = await response.json() as HistoryMatch[];
          const standings = result?.standings ?? snapshotRef.current?.players ?? [];
          const matching = history.find((match) =>
            (!result || match.budget_vnd === result.totalBudget) &&
            (endedAtRef.current === null || Date.parse(match.ended_at) >= endedAtRef.current - 5000) &&
            match.results.length === standings.length &&
            standings.every((player) => match.results.some((row) =>
              row.player_name === player.name && Math.abs(row.final_score - player.score) < 0.01,
            )),
          );
          if (matching && !cancelled) {
            setSavedRewards(matching.results);
            setSavedBudget(matching.budget_vnd);
            return;
          }
        }
      } catch {
        // Live WebSocket results remain available if history is delayed.
      }
      if (!cancelled && attempts < 12) timer = setTimeout(poll, 750);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [phase, result]);

  return (
    <main className="relative h-dvh min-h-[480px] w-full overflow-hidden bg-[#21080d] text-[#fff2d1]">
      <ArenaCanvas snapshot={snapshot} snapshotRef={snapshotRef} mapW={map.w} mapH={map.h} fullMap className="absolute inset-0" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#21080d]/70 via-transparent to-[#21080d]/30" />
      <header className="absolute inset-x-0 top-0 z-10 flex flex-wrap items-start justify-between gap-3 p-4">
        <div className="rounded-xl border border-[#d8aa56]/70 bg-[#300b14]/95 px-4 py-2">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#eac06c]">Tết Arena · TV</p>
          <h1 className="text-xl font-bold capitalize">{phase ?? "Waiting for arena"}</h1>
          <p className="text-xs text-[#efd49b]">{status === "connected" ? "Live connection" : "Reconnecting…"}</p>
        </div>
        <div className="rounded-xl border border-[#d8aa56] bg-[#300b14]/95 px-5 py-2 text-center shadow-lg">
          <p className="text-xs uppercase tracking-wider text-[#eac06c]">Time left</p>
          <p className="text-3xl font-black tabular-nums">{formatTime(snapshot?.timeLeft ?? 0)}</p>
        </div>
      </header>
      <aside className="absolute bottom-16 right-4 z-10 w-56 max-w-[50vw] sm:bottom-auto sm:top-28 sm:w-64">
        <Leaderboard players={snapshot?.players ?? []} />
      </aside>
      {snapshot?.airdrop && <div className="absolute left-4 top-28 z-10 rounded-xl border border-[#eac06c] bg-[#300b14]/95 px-4 py-2 text-sm">UFO airdrop: {Math.round(snapshot.airdrop.x)}, {Math.round(snapshot.airdrop.y)} · {Math.ceil(snapshot.airdrop.timeLeft)}s</div>}
      {error && <p role="alert" className="absolute bottom-16 left-4 z-10 max-w-xs rounded-lg bg-[#6f1825] px-3 py-2 text-sm">{error}</p>}
      <Link href="/" className="absolute bottom-4 left-4 z-10 rounded-lg border border-[#d8aa56]/70 bg-[#300b14]/95 px-3 py-2 text-sm text-[#fff2d1]">Phone controller</Link>
      <ResultsModal open={phase === "ended" && !dismissed} result={result} savedRewards={savedRewards} savedBudget={savedBudget} onClose={() => setDismissed(true)} />
    </main>
  );
}
