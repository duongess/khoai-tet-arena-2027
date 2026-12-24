"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

import ArenaCanvas from "../components/ArenaCanvas";
import Joystick from "../components/Joystick";
import { SocketClient } from "../lib/socket";
import type { SocketStatus } from "../lib/socket";
import type { GameSnapshot, MatchResult } from "../lib/types";

const NAME_KEY = "player_name";
const HUD_UPDATE_MS = 100;
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });

function ItemIcon({ item }: { item: string }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 2.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg aria-hidden="true" viewBox="0 0 32 32" className="h-8 w-8">
      {item === "mushroom" && <><path d="M4 15a12 12 0 0 1 24 0H4Z" {...common} /><path d="M12 15v11h8V15" {...common} /></>}
      {item === "magnet" && <path d="M7 5v14a9 9 0 0 0 18 0V5h-6v14a3 3 0 0 1-6 0V5H7Z" {...common} />}
      {item === "reverse" && <><path d="M25 11H6l5-5M6 21h20l-5 5" {...common} /></>}
      {item === "skip" && <><circle cx="16" cy="16" r="12" {...common} /><path d="M8 24 24 8" {...common} /></>}
      {item === "totem" && <path d="m16 3 11 8-4 14-7 4-7-4-4-14 11-8Zm0 8v11m-5-6h10" {...common} />}
    </svg>
  );
}

export default function HomePage() {
  const clientRef = useRef<SocketClient | null>(null);
  const snapshotRef = useRef<GameSnapshot | null>(null);
  const lastHudUpdateRef = useRef(0);
  const [name, setName] = useState("");
  const [entered, setEntered] = useState(false);
  const [status, setStatus] = useState<SocketStatus>("disconnected");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [result, setResult] = useState<MatchResult | null>(null);
  const [map, setMap] = useState({ w: 2400, h: 1600 });
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(NAME_KEY)?.trim();
      if (saved) {
        setName(saved);
        setEntered(true);
      }
    } catch {
      // Joining still works when storage is unavailable.
    }
  }, []);

  useEffect(() => {
    if (!entered) return;
    snapshotRef.current = null;
    lastHudUpdateRef.current = 0;
    const client = new SocketClient({
      role: "player", name,
      onStatusChange: setStatus,
      onMessage: (message) => {
        if (message.type === "joined") {
          setSessionId(message.sessionId);
          setMap({ w: message.mapW, h: message.mapH });
          setError("");
        } else if (message.type === "state") {
          const previousPhase = snapshotRef.current?.phase;
          snapshotRef.current = message;
          const now = performance.now();
          if (message.phase !== previousPhase || now - lastHudUpdateRef.current >= HUD_UPDATE_MS) {
            lastHudUpdateRef.current = now;
            setSnapshot(message);
          }
          if (message.phase === "playing" && previousPhase !== "playing") setResult(null);
        } else if (message.type === "results") {
          setResult(message);
        } else if (message.type === "error") {
          setError(message.message);
        }
      },
    });
    clientRef.current = client;
    client.join();
    return () => {
      client.disconnect();
      clientRef.current = null;
    };
  }, [entered, name]);

  const join = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = name.trim().slice(0, 32);
    if (!clean) {
      setError("Enter a name to join.");
      return;
    }
    try {
      window.localStorage.setItem(NAME_KEY, clean);
    } catch {
      // Name persistence is optional.
    }
    setError("");
    setName(clean);
    setEntered(true);
  };

  const player = snapshot?.players.find((entry) => entry.sessionId === sessionId);
  const mass = player?.cells.reduce((sum, cell) => sum + cell.mass, 0) ?? 0;
  const canAct = status === "connected" && snapshot?.phase === "playing";
  const reward = result?.standings.find((entry) => entry.sessionId === sessionId)?.giftVnd;
  const effects = Object.entries(player?.activeEffects ?? {});
  const secondsLeft = Math.max(0, Math.ceil(snapshot?.timeLeft ?? 0));

  return (
    <main className="relative h-dvh min-h-[420px] w-full overflow-hidden bg-[#21080d] text-[#fff2d1]">
      <ArenaCanvas snapshot={snapshot} snapshotRef={snapshotRef} mapW={map.w} mapH={map.h} followSessionId={sessionId} className="absolute inset-0" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#26080e]/75 via-transparent to-[#26080e]/75" />
      <header className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-3 p-4" style={{ paddingTop: "max(1rem, env(safe-area-inset-top))" }}>
        <div className="min-w-0 rounded-xl border border-[#dcad57]/70 bg-[#300b14]/90 px-3 py-2 shadow-lg">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#eac06c]">Tết Arena</p>
          <p className="truncate text-lg font-bold">{player?.name ?? (name || "Player")}</p>
          <p className="text-xs capitalize text-[#f4dba6]">{snapshot?.phase ?? "lobby"} · {status}</p>
        </div>
        <div className="flex gap-2 text-center">
          <div className="min-w-16 rounded-xl border border-[#dcad57]/70 bg-[#300b14]/90 px-2 py-2 shadow-lg">
            <p className="text-xs uppercase text-[#eac06c]">Mass</p>
            <p className="text-xl font-bold tabular-nums">{number.format(mass)}</p>
          </div>
          <div className="min-w-16 rounded-xl border border-[#dcad57]/70 bg-[#300b14]/90 px-2 py-2 shadow-lg">
            <p className="text-xs uppercase text-[#eac06c]">Score</p>
            <p className="text-xl font-bold tabular-nums">{number.format(player?.score ?? 0)}</p>
          </div>
        </div>
      </header>
      {entered && snapshot?.phase !== "playing" && (
        <div className="pointer-events-none absolute inset-x-4 top-32 z-10 mx-auto max-w-sm rounded-xl border border-[#e4b75e]/50 bg-[#300b14]/90 px-4 py-3 text-center text-sm">
          {snapshot?.phase === "ended"
            ? reward !== undefined ? "Match ended · Your prize " + money.format(reward) : "Match ended · Waiting for the next round"
            : "Waiting for the host to start the match"}
        </div>
      )}
      {error && entered && <p role="alert" className="absolute inset-x-4 top-52 z-20 mx-auto max-w-sm rounded-lg bg-[#6f1825] px-4 py-2 text-center text-sm">{error}</p>}
      {entered && snapshot?.phase === "playing" && (
        <div className="pointer-events-none absolute inset-x-4 top-28 z-10 mx-auto flex max-w-sm flex-col items-center gap-1 rounded-xl bg-[#300b14]/85 px-3 py-2 text-xs">
          <span>Time left: {Math.floor(secondsLeft / 60).toString().padStart(2, "0")}:{(secondsLeft % 60).toString().padStart(2, "0")}</span>
          {snapshot.airdrop && <span>Airdrop at {Math.round(snapshot.airdrop.x)}, {Math.round(snapshot.airdrop.y)} in {Math.ceil(snapshot.airdrop.timeLeft)}s</span>}
          {effects.length > 0 && <span>{effects.map(([name, seconds]) => `${name} ${Math.ceil(seconds)}s`).join(" · ")}</span>}
          {player?.armedTotem && <span>Totem armed</span>}
          {(player?.shieldTimeLeft ?? 0) > 0 && <span>Shield {Math.ceil(player!.shieldTimeLeft)}s</span>}
        </div>
      )}
      {entered && (
        <footer className="absolute inset-x-0 bottom-0 z-10 flex items-end justify-between gap-2 px-3 pb-3" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          <Joystick disabled={!canAct} onChange={(x, y) => clientRef.current?.sendInput(x, y)} />
          <div className="flex flex-col gap-3 pb-4">
            <button type="button" disabled={!canAct || !player?.heldItem || (player.heldItem === "magnet" && player.cells.length < 2)} onClick={() => clientRef.current?.useItem()} className="flex min-h-16 min-w-24 flex-col items-center justify-center rounded-2xl border-2 border-[#c8abff] bg-[#493074] px-4 font-black tracking-wider shadow-xl disabled:opacity-45" aria-label={player?.heldItem ? `Use ${player.heldItem.replaceAll("_", " ")}` : "No item held"}>{player?.heldItem ? <><ItemIcon item={player.heldItem} /><span className="text-xs">{player.heldItem.toUpperCase()}</span></> : "ITEM"}</button>
          </div>
        </footer>
      )}
      {!entered && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#21080d]/95 p-5">
          <div className="w-full max-w-sm rounded-3xl border-2 border-[#e4b75e] bg-[#340e18] p-6 shadow-2xl">
            <p className="text-xs font-bold uppercase tracking-[0.25em] text-[#e4b75e]">Tết 2027</p>
            <h1 className="mt-2 text-4xl font-black">Tết Arena</h1>
            <p className="mt-2 text-sm text-[#efd49b]">Join from your phone and steer with one thumb.</p>
            <form onSubmit={join} className="mt-7 space-y-4">
              <label htmlFor="player-name" className="block text-sm font-semibold">Your name</label>
              <input id="player-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={32} autoComplete="nickname" required className="w-full rounded-xl border border-[#d8aa56] bg-[#21080d] px-4 py-3 text-lg text-white outline-none focus:border-[#fff0bd]" placeholder="Enter a name" />
              {error && <p role="alert" className="text-sm text-[#ffb0a7]">{error}</p>}
              <button type="submit" className="w-full rounded-xl bg-[#e4b75e] px-4 py-3 font-bold text-[#2b0b12]">Join arena</button>
            </form>
            <nav className="mt-6 flex gap-5 text-sm text-[#efd49b]">
              <Link href="/tv/" className="underline">TV view</Link>
              <Link href="/host/" className="underline">Host panel</Link>
            </nav>
          </div>
        </div>
      )}
    </main>
  );
}
