"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import ArenaCanvas from "../../components/ArenaCanvas";
import ArenaFieldGuide from "../../components/ArenaFieldGuide";
import JoinQrCode from "../../components/JoinQrCode";
import Leaderboard from "../../components/Leaderboard";
import ResultsModal from "../../components/ResultsModal";
import SoundToggle from "../../components/SoundToggle";
import TvCelebration from "../../components/TvCelebration";
import type { SavedReward } from "../../components/ResultsModal";
import { detectLiveEvents } from "../../lib/liveEvents";
import type { LiveEvent } from "../../lib/liveEvents";
import { SoundEngine } from "../../lib/sound";
import { resolveHistoryUrl, SocketClient } from "../../lib/socket";
import type { SocketStatus } from "../../lib/socket";
import type { GameSnapshot, MatchResult } from "../../lib/types";

const HUD_UPDATE_MS = 100;
const FEED_LIFETIME_MS = 5500;
const FEED_KINDS = new Set<LiveEvent["kind"]>(["joined", "event", "npcHit", "totem"]);
const SOUND_FOR_EVENT: Partial<Record<LiveEvent["kind"], Parameters<SoundEngine["play"]>[0]>> = {
  joined: "pickup", event: "pickup", npcHit: "npcHit", totem: "pickup",
  pellet: "pellet", split: "split", pickup: "pickup", start: "start", prestartTick: "prestartTick", countdown: "countdown", end: "end",
  chomperDefeated: "chomperDefeated", ghostReturn: "ghostReturn",
  orbExplosion: "orbExplosion", shellImpact: "shellImpact",
};

interface HistoryMatch {
  budget_vnd: number;
  ended_at: string;
  results: SavedReward[];
}

interface HistoryResponse { matches: HistoryMatch[] }

function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return String(Math.floor(whole / 60)).padStart(2, "0") + ":" + String(whole % 60).padStart(2, "0");
}

export default function TvPage() {
  const [sound] = useState(() => new SoundEngine());
  const [soundMuted, setSoundMuted] = useState(false);
  const clientRef = useRef<SocketClient | null>(null);
  const [feed, setFeed] = useState<Array<{ id: number; text: string; bornAt: number }>>([]);
  const feedIdRef = useRef(0);
  const [status, setStatus] = useState<SocketStatus>("disconnected");
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [result, setResult] = useState<MatchResult | null>(null);
  const [savedRewards, setSavedRewards] = useState<SavedReward[] | null>(null);
  const [savedBudget, setSavedBudget] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [map, setMap] = useState({ w: 3600, h: 2400 });
  const [error, setError] = useState("");
  const [joinUrl, setJoinUrl] = useState("");
  const phaseRef = useRef<GameSnapshot["phase"] | null>(null);
  const snapshotRef = useRef<GameSnapshot | null>(null);
  const lastHudUpdateRef = useRef(0);
  const endedAtRef = useRef<number | null>(null);

  useEffect(() => {
    setJoinUrl(window.location.origin + "/");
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
          const moments = detectLiveEvents(snapshotRef.current, message, true);
          for (const moment of moments) {
            const cue = SOUND_FOR_EVENT[moment.kind];
            if (cue) sound.play(cue, moment.seconds);
          }
          const highlights = moments.filter((moment) => FEED_KINDS.has(moment.kind));
          if (highlights.length) {
            const bornAt = Date.now();
            setFeed((entries) => [...highlights.map((moment) => ({
              id: ++feedIdRef.current, text: moment.text, bornAt,
            })), ...entries.filter((entry) => bornAt - entry.bornAt < FEED_LIFETIME_MS)].slice(0, 4));
          }
          const previousPhase = phaseRef.current;
          if (message.phase === "playing" && previousPhase !== "playing") {
            setFeed([]);
            setResult(null);
            setSavedRewards(null);
            setSavedBudget(null);
            setDismissed(false);
            endedAtRef.current = null;
          }
          if (message.phase === "lobby" && previousPhase === "ended") {
            setResult(null);
            setSavedRewards(null);
            setSavedBudget(null);
            setDismissed(false);
            endedAtRef.current = null;
          }
          if (message.phase === "ended" && previousPhase !== "ended") {
            endedAtRef.current = previousPhase === "playing" ? Date.now() : null;
            setDismissed(false);
            sound.play("celebration");
            sound.play("applause");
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
    clientRef.current = client;
    client.join();
    return () => { client.disconnect(); clientRef.current = null; sound.close(); };
  }, [sound]);

  useEffect(() => {
    if (!feed.length) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setFeed((entries) => {
        const fresh = entries.filter((entry) => now - entry.bornAt < FEED_LIFETIME_MS);
        return fresh.length === entries.length ? entries : fresh;
      });
    }, 500);
    return () => window.clearInterval(timer);
  }, [feed.length]);

  useEffect(() => {
    const unlock = () => {
      void sound.unlock().then((unlocked) => {
        if (!unlocked) return;
        window.removeEventListener("pointerdown", unlock, true);
        window.removeEventListener("keydown", unlock, true);
        window.removeEventListener("click", unlock, true);
      });
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    window.addEventListener("click", unlock, true);
    return () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      window.removeEventListener("click", unlock, true);
    };
  }, [sound]);

  const phase = snapshot?.phase;
  const joinedHumans = phase === "lobby"
    ? snapshot?.players.filter((player) => !player.isBot && player.isConnected) ?? []
    : [];
  useEffect(() => {
    if (phase !== "ended") return;
    const timer = window.setInterval(() => sound.play("firework"), 1100);
    return () => window.clearInterval(timer);
  }, [phase, sound]);
  useEffect(() => {
    if (phase !== "ended") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const poll = async () => {
      attempts += 1;
      try {
        const response = await fetch(resolveHistoryUrl(), { cache: "no-store" });
        if (response.ok) {
          const history = await response.json() as HistoryResponse;
          const standings = (result?.standings ?? snapshotRef.current?.players ?? []).filter((player) => !player.isBot);
          const matching = history.matches.find((match) =>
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
    <main className="relative h-dvh min-h-[480px] w-full overflow-hidden bg-[#F7F3EA] text-[#243247]">
      <ArenaCanvas snapshot={snapshot} snapshotRef={snapshotRef} mapW={map.w} mapH={map.h} fullMap className="absolute inset-0" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#F7F3EA]/25 via-transparent to-[#F7F3EA]/15" />
      <header className="absolute inset-x-0 top-0 z-10 flex flex-wrap items-start justify-between gap-3 p-4" style={{ paddingTop: "max(1rem, env(safe-area-inset-top))", paddingRight: "max(1rem, env(safe-area-inset-right))" }}>
        <div className="note-panel px-4 py-2">
          <p className="note-heading text-xl text-[#9A3412]">Tết Arena · TV</p>
          <h1 className="note-heading text-2xl capitalize">{phase ?? "Waiting for arena"}</h1>
          <p className="text-xs text-[#526075]">{status === "connected" ? "Live connection" : "Reconnecting…"}</p>
        </div>
        <div className="ml-auto flex items-start gap-2">
          <div className="note-panel px-5 py-2 text-center">
            <p className="text-xs uppercase tracking-wider text-[#9A3412]">{phase === "countdown" ? "Starts in" : "Time left"}</p>
            <p className="note-numeric text-3xl font-black">{phase === "countdown" ? Math.ceil(snapshot?.countdownLeft ?? 0) : formatTime(snapshot?.timeLeft ?? 0)}</p>
          </div>
          <SoundToggle muted={soundMuted} onToggle={() => { void sound.setMuted(!soundMuted).then(setSoundMuted); }} />
        </div>
      </header>
      {phase === "lobby" && <div className="absolute right-4 top-28 z-10 flex max-h-[calc(100dvh-8rem)] w-80 max-w-[55vw] flex-col gap-3">
        <aside aria-label="Joined players" className="note-panel max-h-[25dvh] shrink-0 overflow-y-auto p-3 sm:p-4">
        <h2 className="note-heading text-xl text-[#9A3412]">Joined players <span className="note-numeric">{joinedHumans.length}</span></h2>
        {joinedHumans.length ? <ol className="mt-2 space-y-1 text-sm font-semibold">
          {joinedHumans.map((player, index) => <li key={player.sessionId} className="flex gap-2 border-b border-[#B9C7D1]/55 pb-1 last:border-0">
            <span className="note-numeric text-[#9A3412]">{index + 1}.</span>
            <span className="min-w-0 break-words">{player.name}</span>
          </li>)}
        </ol> : <p className="note-readable mt-2 text-sm text-[#526075]">Waiting for players to scan the QR code.</p>}
        </aside>
        <ArenaFieldGuide className="min-h-0 overflow-y-auto p-3 sm:p-4" />
      </div>}
      {phase === "ended" && <aside className="absolute bottom-16 right-4 z-10 w-64 max-w-[65vw] sm:bottom-auto sm:top-28 sm:w-80">
        <Leaderboard players={snapshot?.players ?? []} result={result} />
      </aside>}
      {phase === "ended" && <TvCelebration />}
      {snapshot?.airdrop && <div className="note-panel note-readable absolute left-4 top-28 z-10 px-4 py-2 text-sm">UFO airdrop: {Math.round(snapshot.airdrop.x)}, {Math.round(snapshot.airdrop.y)} · {Math.ceil(snapshot.airdrop.timeLeft)}s</div>}
      <aside aria-label="Live event feed" aria-live="polite" className={`pointer-events-none absolute left-4 z-10 w-56 max-w-[48vw] ${snapshot?.airdrop ? "top-44" : "top-28"}`}>
        <ol className="space-y-1.5">
          {feed.map((entry) => <li key={entry.id} className="tv-feed-entry note-panel px-3 py-2 text-xs font-semibold">
            <span className="mr-1 text-[#9A3412]" aria-hidden="true">◆</span>{entry.text}
          </li>)}
        </ol>
      </aside>
      {error && <p role="alert" className="absolute bottom-16 left-4 z-10 max-w-xs rounded-lg bg-[#FFF0ED] px-3 py-2 text-sm text-[#9F1D1D]">{error}</p>}
      <div className="note-panel absolute bottom-4 left-4 z-10 p-3">
        <p className="note-heading mb-2 text-center text-xl text-[#9A3412]">Scan to join</p>
        <JoinQrCode url={joinUrl} />
        <Link href="/" className="note-readable mt-2 block text-center text-sm text-[#243247] underline">Phone controller</Link>
        <p className="note-readable mt-1 max-w-40 break-all text-center text-sm text-[#526075]">{joinUrl}</p>
        {joinUrl.includes("localhost") || joinUrl.includes("127.0.0.1")
          ? <p className="note-readable mt-1 max-w-40 text-center text-sm text-[#9A3412]">Open TV using the LAN IP for phone scanning.</p> : null}
      </div>
      <ResultsModal open={phase === "ended" && !dismissed} result={result} savedRewards={savedRewards} savedBudget={savedBudget}
        soundControl={<SoundToggle muted={soundMuted} onToggle={() => { void sound.setMuted(!soundMuted).then(setSoundMuted); }} />}
        onClose={() => setDismissed(true)} />
    </main>
  );
}
