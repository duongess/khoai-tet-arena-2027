"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

import ArenaCanvas from "../components/ArenaCanvas";
import ArenaFieldGuide from "../components/ArenaFieldGuide";
import ItemBar from "../components/ItemBar";
import LanguageToggle from "../components/LanguageToggle";
import Joystick from "../components/Joystick";
import ResultsModal from "../components/ResultsModal";
import type { SavedReward } from "../components/ResultsModal";
import SoundToggle from "../components/SoundToggle";
import { PLAYER_COLORS } from "../lib/colors";
import { connectionLabel, phaseLabel, tr, useDeviceLanguage } from "../lib/i18n";
import { detectLiveEvents } from "../lib/liveEvents";
import type { LiveEvent } from "../lib/liveEvents";
import { SoundEngine } from "../lib/sound";
import { resolveHistoryUrl, SocketClient } from "../lib/socket";
import type { SocketStatus } from "../lib/socket";
import type { GameSnapshot, MatchResult } from "../lib/types";

const NAME_KEY = "player_name";
const COLOR_KEY = "player_color";
const HUD_UPDATE_MS = 100;
const SOUND_FOR_EVENT: Partial<Record<LiveEvent["kind"], Parameters<SoundEngine["play"]>[0]>> = {
  pellet: "pellet", split: "split", pickup: "pickup", npcHit: "npcHit",
  event: "pickup", totem: "pickup", start: "start", prestartTick: "prestartTick", countdown: "countdown", end: "end",
  chomperDefeated: "chomperDefeated", ghostReturn: "ghostReturn",
  orbExplosion: "orbExplosion", shellImpact: "shellImpact",
  starWhoosh: "starWhoosh", starBlast: "starBlast",
};
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });

interface HistoryResponse {
  matches: Array<{ budget_vnd: number; ended_at: string; results: SavedReward[] }>;
}

export default function HomePage() {
  const [language, setLanguage] = useDeviceLanguage();
  const [sound] = useState(() => new SoundEngine());
  const [soundMuted, setSoundMuted] = useState(false);
  const clientRef = useRef<SocketClient | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const snapshotRef = useRef<GameSnapshot | null>(null);
  const lastHudUpdateRef = useRef(0);
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(PLAYER_COLORS[0]);
  const [status, setStatus] = useState<SocketStatus>("disconnected");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [snapshotReceivedAt, setSnapshotReceivedAt] = useState(0);
  const [result, setResult] = useState<MatchResult | null>(null);
  const [savedRewards, setSavedRewards] = useState<SavedReward[] | null>(null);
  const [savedBudget, setSavedBudget] = useState<number | null>(null);
  const [dismissedResults, setDismissedResults] = useState(false);
  const endedAtRef = useRef<number | null>(null);
  const [map, setMap] = useState({ w: 3600, h: 2400 });
  const [error, setError] = useState("");
  const [waitingNextMatch, setWaitingNextMatch] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const guideToggleRef = useRef<HTMLButtonElement>(null);
  const guideCloseRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let savedName = "";
    try {
      savedName = window.localStorage.getItem(NAME_KEY)?.trim() ?? "";
      const savedColor = window.localStorage.getItem(COLOR_KEY);
      if (savedName) setName(savedName);
      if (savedColor && PLAYER_COLORS.some((entry) => entry === savedColor)) setColor(savedColor);
    } catch {
      // Local storage is optional.
    }
    snapshotRef.current = null;
    lastHudUpdateRef.current = 0;
    const client = new SocketClient({
      role: "player", name: savedName || "Player",
      onStatusChange: setStatus,
      onMessage: (message) => {
        if (message.type === "joined") {
          lastHudUpdateRef.current = 0;
          sessionIdRef.current = message.sessionId;
          setSessionId(message.sessionId);
          setMap({ w: message.mapW, h: message.mapH });
          setError("");
        } else if (message.type === "state") {
          if (message.phase === "lobby") setWaitingNextMatch(false);
          const moments = detectLiveEvents(snapshotRef.current, message, sessionIdRef.current ?? undefined);
          for (const moment of moments) {
            if (moment.playerId && moment.playerId !== sessionIdRef.current) continue;
            const cue = SOUND_FOR_EVENT[moment.kind];
            if (cue) sound.play(cue, moment.seconds);
          }
          const previousPhase = snapshotRef.current?.phase;
          snapshotRef.current = message;
          const now = performance.now();
          if (message.phase !== previousPhase || now - lastHudUpdateRef.current >= HUD_UPDATE_MS) {
            lastHudUpdateRef.current = now;
            setSnapshot(message);
            setSnapshotReceivedAt(now);
          }
          if (message.phase === "playing" && previousPhase !== "playing") {
            setResult(null);
            setSavedRewards(null);
            setSavedBudget(null);
            setDismissedResults(false);
            endedAtRef.current = null;
          }
          if (message.phase === "ended" && previousPhase !== "ended") {
            endedAtRef.current = previousPhase === "playing" ? Date.now() : null;
            setDismissedResults(false);
            sound.play("applause");
          }
        } else if (message.type === "results") {
          setResult(message);
        } else if (message.type === "error") {
          if (message.code === "match_in_progress") {
            snapshotRef.current = null;
            setSnapshot(null);
            setResult(null);
            setError("");
            setWaitingNextMatch(true);
          } else if (message.code !== "item_unavailable") {
            setError(message.message);
          }
        }
      },
    });
    clientRef.current = client;
    client.join();
    return () => {
      client.disconnect();
      clientRef.current = null;
    };
  }, [sound]);

  useEffect(() => () => sound.close(), [sound]);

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
  useEffect(() => {
    if (phase !== "lobby") setGuideOpen(false);
  }, [phase]);
  useEffect(() => {
    if (!guideOpen) return;
    guideCloseRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setGuideOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      guideToggleRef.current?.focus();
    };
  }, [guideOpen]);
  const keepScreenAwake = status === "connected" &&
    (phase === "lobby" || phase === "countdown" || phase === "playing");
  useEffect(() => {
    if (!keepScreenAwake || !navigator.wakeLock?.request) return;
    let active = true;
    let requesting = false;
    let sentinel: WakeLockSentinel | null = null;
    const acquire = async () => {
      if (!active || document.hidden || requesting) return;
      if (sentinel && !sentinel.released) return;
      requesting = true;
      try {
        const lock = await navigator.wakeLock?.request("screen");
        if (!lock) return;
        if (!active || document.hidden) {
          await lock.release();
          return;
        }
        sentinel = lock;
      } catch {
        // Unsupported contexts and device policies can deny the request.
      } finally {
        requesting = false;
      }
    };
    const onVisibilityChange = () => { if (!document.hidden) void acquire(); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    void acquire();
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (sentinel && !sentinel.released) void sentinel.release().catch(() => {});
    };
  }, [keepScreenAwake]);

  useEffect(() => {
    if (phase !== "ended") return;
    const timer = window.setInterval(() => sound.play("firework"), 1100);
    return () => window.clearInterval(timer);
  }, [phase, sound]);
  useEffect(() => {
    if (phase !== "ended" || !result) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const poll = async () => {
      attempts += 1;
      try {
        const response = await fetch(resolveHistoryUrl(), { cache: "no-store" });
        if (response.ok) {
          const history = await response.json() as HistoryResponse;
          const humans = result.standings.filter((entry) => !entry.isBot);
          const match = history.matches.find((entry) =>
            entry.budget_vnd === result.totalBudget &&
            (endedAtRef.current === null || Date.parse(entry.ended_at) >= endedAtRef.current - 5000) &&
            entry.results.length === humans.length &&
            humans.every((player) => entry.results.some((row) =>
              row.player_name === player.name && Math.abs(row.final_score - player.score) < 0.01)),
          );
          if (match && !cancelled) {
            setSavedRewards(match.results);
            setSavedBudget(match.budget_vnd);
            return;
          }
        }
      } catch {
        // The final WebSocket allocation remains visible while history is pending.
      }
      if (!cancelled && attempts < 12) timer = setTimeout(poll, 750);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [phase, result]);

  const toggleReady = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = name.trim().slice(0, 32);
    if (!clean) {
      setError("Enter a name to join.");
      return;
    }
    try {
      window.localStorage.setItem(NAME_KEY, clean);
      window.localStorage.setItem(COLOR_KEY, color);
    } catch {
      // Name persistence is optional.
    }
    setError("");
    setName(clean);
    clientRef.current?.setReady(clean, color, !player?.ready);
  };

  const player = snapshot?.players.find((entry) => entry.sessionId === sessionId);
  const mass = player?.cells.reduce((sum, cell) => sum + cell.mass, 0) ?? 0;
  const canAct = status === "connected" && snapshot?.phase === "playing";
  const ownedChompers = snapshot?.npcs.filter((npc) => npc.kind === "pacman" &&
    npc.ownerId === sessionId && npc.state === "active") ?? [];
  const personalResult = result?.standings.find((entry) => entry.sessionId === sessionId);
  const reward = personalResult?.rewardVnd;

  if (waitingNextMatch) {
    return (
      <main className="player-screen flex items-center justify-center bg-[#F7F3EA] p-4 text-[#243247]">
        <div className="note-card note-card--taped player-scroll-card max-h-full w-full max-w-sm overflow-y-auto p-6 text-center">
          <p className="note-heading text-xl text-[#9A3412]">Tết Arena</p>
          <h1 className="note-title mt-4 text-4xl">{tr(language, "Ván đang diễn ra — đợi ván sau nhé!", "A match is in progress — join the next one!")}</h1>
          <p className="note-readable mt-4 text-sm text-[#526075]">{tr(language, "Bạn sẽ vào sảnh tự động khi chủ phòng mở ván mới.", "You'll enter the lobby automatically when the host opens a new match.")}</p>
        </div>
      </main>
    );
  }

  return (
    <main className={`player-screen relative bg-[#F7F3EA] text-[#243247] ${!phase || phase === "lobby" ? "player-screen--lobby" : ""}`}>
      <ArenaCanvas snapshot={snapshot} snapshotRef={snapshotRef} mapW={map.w} mapH={map.h}
        followSessionId={sessionId} fullMap={phase === "lobby" || phase === "countdown" || !phase}
        focusPrematchOnMobile className="absolute inset-0" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#F7F3EA]/25 via-transparent to-[#F7F3EA]/25" />
      {phase !== "lobby" && <header className="player-hud-header pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-3 p-4" style={{ paddingTop: "max(1rem, env(safe-area-inset-top))", paddingRight: "max(1rem, env(safe-area-inset-right))" }}>
        <div className="note-panel min-w-0 px-3 py-2">
          <p className="note-heading text-xl text-[#9A3412]">Tết Arena</p>
          <p className="truncate text-lg font-bold">{player?.name ?? (name || tr(language, "Người chơi", "Player"))}</p>
          <p className="text-xs capitalize text-[#526075]">{phaseLabel(language, snapshot?.phase ?? "lobby")} · {connectionLabel(language, status)}</p>
          {player?.armedTotem && <span role="status" aria-label={tr(language, "Đã trang bị Rescue Totem", "Rescue Totem armed")}
            className="mt-1 inline-flex items-center gap-1 rounded-md border border-[#38745D] bg-[#E5F3E6] px-1.5 py-0.5 text-[10px] font-bold text-[#245B44]">
            <svg viewBox="0 0 40 40" className="h-3.5 w-3.5" aria-hidden="true">
              <path d="M20 2 35 10 32 27 20 38 8 27 5 10 20 2Z" fill="#61AF83" stroke="#263143" strokeWidth="3" />
              <path d="M20 10v20 M12 20h16" fill="none" stroke="#263143" strokeWidth="3" />
            </svg>Totem
          </span>}
        </div>
        {snapshot?.phase === "ended" && <div className="flex gap-2 text-center">
          <div className="note-panel min-w-16 px-2 py-2">
            <p className="text-xs uppercase text-[#9A3412]">{tr(language, "Khối", "Mass")}</p>
            <p className="note-numeric text-xl font-bold">{number.format(mass)}</p>
          </div>
          <div className="note-panel min-w-16 px-2 py-2">
            <p className="text-xs uppercase text-[#9A3412]">{tr(language, "Điểm", "Score")}</p>
            <p className="note-numeric text-xl font-bold">{number.format(player?.score ?? 0)}</p>
          </div>
        </div>}
        {(phase === "countdown" || phase === "playing" || phase === "ended") && <div className="pointer-events-auto flex items-center gap-2">
          {phase === "playing" && ownedChompers.map((chomper, index) => <button key={chomper.id} type="button" disabled={!canAct}
            onClick={() => clientRef.current?.recallNpc(chomper.id)}
            className="note-button relative flex h-11 w-11 items-center justify-center p-1.5 disabled:opacity-45"
            aria-label={tr(language, `Gọi Chomper ${index + 1} về nhập khối đã ăn`, `Recall Chomper ${index + 1} to merge its collected mass`)} title={tr(language, `Gọi Chomper ${index + 1} về`, `Recall Chomper ${index + 1}`)}>
            <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true" focusable="false">
              <path d="M20 3a17 17 0 1 0 12 29L20 20 35 11A17 17 0 0 0 20 3Z"
                fill="#E77C68" stroke="#263143" strokeWidth="2.3" strokeLinejoin="round" />
              <circle cx="16" cy="11" r="2" fill="#263143" />
            </svg>
            <span className="note-numeric absolute bottom-0 right-0 rounded bg-[#F7F3EA] px-0.5 text-[10px] font-bold">{index + 1}</span>
          </button>)}
          <SoundToggle language={language} muted={soundMuted} onToggle={() => { void sound.setMuted(!soundMuted).then(setSoundMuted); }} />
        </div>}
      </header>}
      {phase === "ended" && dismissedResults && (
        <div className="note-panel pointer-events-none absolute inset-x-4 top-32 z-10 mx-auto max-w-sm px-4 py-3 text-center text-sm">
          <p className="note-numeric font-bold">{reward !== undefined ? tr(language, "Thưởng: ", "Your prize ") + money.format(reward) : tr(language, "Trận đã kết thúc", "Match ended")}</p>
          <p className="note-wish mt-1">{personalResult?.wish}</p>
        </div>
      )}
      {error && phase !== "lobby" && <p role="alert" className="absolute inset-x-4 top-52 z-20 mx-auto max-w-sm rounded-lg bg-[#FFF0ED] px-4 py-2 text-center text-sm text-[#9F1D1D]">{error}</p>}
      {phase === "playing" && (player?.shieldTimeLeft ?? 0) > 0 && (
        <div className="note-panel note-readable pointer-events-none absolute inset-x-4 top-28 z-10 mx-auto flex max-w-sm flex-col items-center gap-1 px-3 py-2 text-xs">
          {(player?.shieldTimeLeft ?? 0) > 0 && <span>{tr(language, "Khiên", "Shield")} {Math.ceil(player!.shieldTimeLeft)}s</span>}
        </div>
      )}
      {phase === "playing" && (
        <footer className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-0">
          <div className="pointer-events-auto absolute left-2" style={{ bottom: "max(0.75rem, env(safe-area-inset-bottom))", marginLeft: "env(safe-area-inset-left)" }}>
            <Joystick disabled={!canAct} onChange={(x, y) => clientRef.current?.sendInput(x, y)} />
          </div>
          <div className="pointer-events-auto absolute right-2" style={{ bottom: "max(0.75rem, env(safe-area-inset-bottom))", marginRight: "env(safe-area-inset-right)" }}>
            <ItemBar player={player} canAct={canAct} worldTimeMs={snapshot?.worldTimeMs ?? 0} receivedAtMs={snapshotReceivedAt} language={language} onUse={(item) => {
              if (item === "shooting_star" && player?.inventory.shooting_star && !player.starFlying &&
                  !player.activeEffects.reverse && !player.activeEffects.vortex) sound.play("starWhoosh");
              clientRef.current?.useItem(item);
            }} />
          </div>
        </footer>
      )}
      <ResultsModal open={phase === "ended" && !dismissedResults}
        result={result} savedRewards={savedRewards} savedBudget={savedBudget}
        sessionId={sessionId} language={language} soundControl={<SoundToggle language={language} muted={soundMuted} onToggle={() => { void sound.setMuted(!soundMuted).then(setSoundMuted); }} />}
        onClose={() => setDismissedResults(true)} />
      {(!phase || phase === "lobby") && (
        <div className="player-lobby-overlay absolute inset-0 z-20 flex items-center justify-center p-4">
          <div inert={guideOpen} className="note-card note-card--taped player-scroll-card player-lobby-card w-full max-w-sm overflow-y-auto p-5 sm:p-6">
            {phase === "lobby" && <button ref={guideToggleRef} type="button" aria-label={tr(language, "Mở sổ tay đấu trường", "Open arena field guide")}
              aria-controls="phone-arena-guide" aria-expanded={guideOpen}
              onClick={() => setGuideOpen(true)}
              className="arena-guide-toggle note-button absolute right-4 top-4 z-30 flex h-9 w-9 items-center justify-center text-2xl">?</button>}
            <div className="flex justify-end gap-2 pr-11">
              <LanguageToggle language={language} onChange={setLanguage} />
              <SoundToggle language={language} muted={soundMuted} onToggle={() => { void sound.setMuted(!soundMuted).then(setSoundMuted); }} />
            </div>
            <p className="text-xs font-bold uppercase tracking-[0.25em] text-[#B45309]">Tết 2027</p>
            <h1 className="note-title mt-2 text-5xl">Tết Arena</h1>
            <p className="mt-2 text-sm text-[#526075]">{tr(language, "Chọn tên và màu, rồi báo sẵn sàng để chủ phòng bắt đầu.", "Choose your name and color, then get ready for the host.")}</p>
            <form onSubmit={toggleReady} className="mt-5 space-y-4">
              <label htmlFor="player-name" className="note-label block">{tr(language, "Tên của bạn", "Your name")}</label>
              <input id="player-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={32} autoComplete="nickname" required className="note-field w-full px-4 py-3 text-lg text-[#243247] outline-none" placeholder={tr(language, "Nhập tên", "Enter a name")} />
              <fieldset>
                <legend className="note-label mb-2">{tr(language, "Màu của bạn · 25 lựa chọn", "Your color · 25 choices")}</legend>
                <div className="grid grid-cols-5 gap-2">
                  {PLAYER_COLORS.map((choice, index) => <label key={choice} className="relative aspect-square min-h-10 cursor-pointer">
                    <input type="radio" name="player-color" value={choice} checked={color === choice} onChange={() => setColor(choice)} aria-label={tr(language, `Màu ${index + 1}`, `Color ${index + 1}`)} className="peer sr-only" />
                    <span className="flex h-full w-full items-center justify-center rounded-lg border-2 border-[#243247] text-xs font-black text-white shadow-sm ring-offset-2 ring-offset-[#FFFCF5] peer-checked:ring-2 peer-checked:ring-[#B45309] peer-focus-visible:ring-2 peer-focus-visible:ring-[#2648A2]" style={{ backgroundColor: choice }}>{index + 1}</span>
                  </label>)}
                </div>
              </fieldset>
              {error && <p role="alert" className="text-sm text-[#9F1D1D]">{error === "Enter a name to join." ? tr(language, "Nhập tên để vào chơi.", error) : error}</p>}
              <button type="submit" disabled={status !== "connected"} aria-pressed={player?.ready ?? false} className="note-button note-button--primary w-full px-4 py-3 disabled:opacity-45">
                {status !== "connected" ? tr(language, "Đang kết nối…", "Connecting…") : player?.ready ? tr(language, "Đã sẵn sàng ✓ · Chạm để hủy", "Ready ✓ · Tap to unready") : tr(language, "Sẵn sàng", "Ready")}
              </button>
              <p className="text-center text-xs text-[#526075]">{player?.ready ? tr(language, "Bạn đã sẵn sàng. Đang đợi chủ phòng bắt đầu.", "You are ready. Waiting for the host to start.") : tr(language, "Chủ phòng sẽ tự bắt đầu trận.", "The host starts the match manually.")}</p>
            </form>
            <nav className="mt-6 flex gap-5 text-sm text-[#526075]">
              <Link href="/tv/" className="underline">{tr(language, "Màn hình TV", "TV view")}</Link>
              <Link href="/host/" className="underline">{tr(language, "Bảng chủ phòng", "Host panel")}</Link>
            </nav>
          </div>
          {phase === "lobby" && guideOpen && <div className="absolute inset-0 z-40 flex items-center justify-center p-4">
            <button type="button" aria-label={tr(language, "Đóng sổ tay đấu trường", "Close arena field guide")} onClick={() => setGuideOpen(false)}
              className="absolute inset-0 cursor-default bg-[#243247]/55" />
            <div role="dialog" aria-modal="true" aria-label={tr(language, "Sổ tay đấu trường", "Arena field guide")}
              className="arena-guide-modal note-card relative z-10 max-h-[calc(100dvh-2rem)] w-full max-w-2xl overflow-y-auto">
              <div className="sticky top-0 z-10 flex justify-end bg-[#FFFCF5]/95 px-3 py-2">
                <button ref={guideCloseRef} type="button" aria-label={tr(language, "Đóng sổ tay đấu trường", "Close arena field guide")}
                  onClick={() => setGuideOpen(false)} className="note-button flex h-10 w-10 items-center justify-center text-3xl">×</button>
              </div>
              <ArenaFieldGuide id="phone-arena-guide" plain language={language} className="px-4 pb-4 sm:px-6" />
            </div>
          </div>}
        </div>
      )}
    </main>
  );
}
