"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

import JoinQrCode from "../../components/JoinQrCode";
import { SocketClient } from "../../lib/socket";
import type { SocketStatus } from "../../lib/socket";
import type { GameSnapshot } from "../../lib/types";

const HUD_UPDATE_MS = 100;

export default function HostPage() {
  const clientRef = useRef<SocketClient | null>(null);
  const snapshotRef = useRef<GameSnapshot | null>(null);
  const lastHudUpdateRef = useRef(0);
  const settingsReceivedRef = useRef(false);
  const shareInputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<SocketStatus>("disconnected");
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [durationSec, setDurationSec] = useState(600);
  const [budgetVnd, setBudgetVnd] = useState(1_000_000);
  const [botCount, setBotCount] = useState(0);
  const [shareUrl, setShareUrl] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    snapshotRef.current = null;
    lastHudUpdateRef.current = 0;
    settingsReceivedRef.current = false;
    setShareUrl(window.location.origin + "/");
    const client = new SocketClient({
      role: "host", onStatusChange: setStatus,
      onMessage: (message) => {
        if (message.type === "state") {
          if (!settingsReceivedRef.current) {
            settingsReceivedRef.current = true;
            setBotCount(message.botCount);
          }
          const previousPhase = snapshotRef.current?.phase;
          snapshotRef.current = message;
          const now = performance.now();
          if (message.phase !== previousPhase || now - lastHudUpdateRef.current >= HUD_UPDATE_MS) {
            lastHudUpdateRef.current = now;
            setSnapshot(message);
          }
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
  }, []);

  const start = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!Number.isInteger(durationSec) || durationSec <= 0 || !Number.isInteger(budgetVnd) || budgetVnd < 0 || !Number.isInteger(botCount) || botCount < 0 || botCount > 6) {
      setError("Enter a positive duration, a nonnegative whole VND budget, and 0–6 bots.");
      return;
    }
    setError("");
    clientRef.current?.hostConfig(durationSec, budgetVnd, botCount);
    clientRef.current?.hostStart();
  };

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopyStatus("Copied");
    } catch {
      shareInputRef.current?.select();
      setCopyStatus("Select and copy this URL");
    }
  };

  const phase = snapshot?.phase ?? "lobby";
  const connectedPlayers = snapshot?.players.filter((player) => !player.isBot && player.isConnected).length ?? 0;
  const joinedPlayers = snapshot?.players.filter((player) => !player.isBot).length ?? 0;
  const readyCount = snapshot?.players.filter((player) => !player.isBot && player.isConnected && player.ready).length ?? 0;
  const isLocal = shareUrl.includes("localhost") || shareUrl.includes("127.0.0.1");

  return (
    <main className="paper-page min-h-dvh px-4 py-8 text-[#243247] sm:px-8">
      <div className="mx-auto max-w-3xl">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.25em] text-[#B45309]">Tết Arena · Host</p>
            <h1 className="mt-2 text-4xl font-black">Match control</h1>
          </div>
          <nav className="flex flex-wrap gap-3">
            <Link href="/tv/" className="rounded-xl border border-[#BEA985] px-4 py-2 text-sm font-semibold">Open TV view</Link>
            <Link href="/history/" className="rounded-xl border border-[#BEA985] px-4 py-2 text-sm font-semibold">Match history</Link>
          </nav>
        </header>
        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-[#BEA985]/60 bg-[#FFFCF5] p-4">
            <p className="text-xs uppercase tracking-wider text-[#B45309]">Status</p>
            <p className="mt-2 text-2xl font-bold capitalize">{phase}</p>
            <p className="text-sm text-[#526075]">{status === "connected" ? "Connected" : "Reconnecting…"}</p>
          </div>
          <div className="rounded-2xl border border-[#BEA985]/60 bg-[#FFFCF5] p-4">
            <p className="text-xs uppercase tracking-wider text-[#B45309]">Players online</p>
            <p className="mt-2 text-3xl font-bold tabular-nums">{connectedPlayers}</p>
            <p className="text-sm text-[#526075]">{joinedPlayers} joined total · {snapshot?.players.filter((player) => player.isBot).length ?? 0} bots</p>
            <p className="mt-2 text-lg font-bold tabular-nums text-[#9A3412]" aria-label="Ready players" aria-live="polite">Ready {readyCount} / {joinedPlayers}</p>
          </div>
          <div className="rounded-2xl border border-[#BEA985]/60 bg-[#FFFCF5] p-4">
            <p className="text-xs uppercase tracking-wider text-[#B45309]">Time left</p>
            <p className="mt-2 text-3xl font-bold tabular-nums">{Math.ceil(snapshot?.timeLeft ?? 0)}s</p>
          </div>
        </div>
        <form onSubmit={start} className="mt-6 rounded-2xl border border-[#BEA985]/60 bg-[#FFFCF5] p-5 sm:p-6">
          <h2 className="text-xl font-bold">Start a round</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <label className="block text-sm font-semibold">
              Duration (seconds)
              <input type="number" min="1" step="1" value={durationSec} onChange={(event) => setDurationSec(Number(event.target.value))} className="mt-2 w-full rounded-xl border border-[#BEA985] bg-[#F7F3EA] px-4 py-3 text-lg text-[#243247] outline-none focus:border-[#B45309]" />
            </label>
            <label className="block text-sm font-semibold">
              Prize budget (VND)
              <input type="number" min="0" step="1000" value={budgetVnd} onChange={(event) => setBudgetVnd(Number(event.target.value))} className="mt-2 w-full rounded-xl border border-[#BEA985] bg-[#F7F3EA] px-4 py-3 text-lg text-[#243247] outline-none focus:border-[#B45309]" />
            </label>
            <label className="block text-sm font-semibold">
              Solo testing bots (0–6)
              <input type="number" min="0" max="6" step="1" value={botCount} onChange={(event) => setBotCount(Number(event.target.value))} className="mt-2 w-full rounded-xl border border-[#BEA985] bg-[#F7F3EA] px-4 py-3 text-lg text-[#243247] outline-none focus:border-[#B45309]" />
            </label>
          </div>
          <div className="mt-6 flex flex-wrap gap-3">
            <button type="submit" disabled={status !== "connected" || phase !== "lobby"} className="rounded-xl bg-[#B45309] px-6 py-3 font-bold text-[#FFFFFF] disabled:opacity-45">Start Match</button>
            <button type="button" disabled={status !== "connected" || phase !== "playing"} onClick={() => clientRef.current?.hostEnd()} className="rounded-xl border-2 border-[#B4232F] bg-[#B4232F] px-6 py-3 font-bold text-white disabled:opacity-45">End Match</button>
            <button type="button" disabled={status !== "connected" || phase !== "ended"} onClick={() => clientRef.current?.hostReset()} className="rounded-xl border-2 border-[#B45309] px-6 py-3 font-bold disabled:opacity-45">Quick rematch · Return to lobby</button>
          </div>
          {error && <p role="alert" className="mt-4 text-sm text-[#9F1D1D]">{error}</p>}
        </form>
        <section className="mt-6 rounded-2xl border border-[#BEA985]/60 bg-[#FFFCF5] p-5 sm:p-6" aria-label="Phone join URL">
          <h2 className="text-xl font-bold">Invite phones</h2>
          <p className="mt-1 text-sm text-[#526075]">Share this URL with phones on the same Wi-Fi.</p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input ref={shareInputRef} type="url" value={shareUrl} onChange={(event) => setShareUrl(event.target.value)} aria-label="Phone join URL" className="min-w-0 flex-1 rounded-xl border border-[#BEA985] bg-[#F7F3EA] px-4 py-3 text-[#243247] outline-none focus:border-[#B45309]" />
            <button type="button" onClick={copyUrl} disabled={!shareUrl} className="rounded-xl border border-[#B45309] px-5 py-3 font-semibold disabled:opacity-45">Copy URL</button>
          </div>
          {isLocal && <p className="mt-3 text-sm text-[#9A3412]">Replace localhost with this computer&apos;s LAN IP before sharing.</p>}
          {copyStatus && <p role="status" className="mt-2 text-sm text-[#526075]">{copyStatus}</p>}
          <div className="mt-5 flex flex-wrap items-center gap-5">
            <JoinQrCode url={shareUrl} />
            <p className="max-w-xs text-sm text-[#526075]">Scan this code on a phone connected to the same Wi-Fi to join.</p>
          </div>
        </section>
      </div>
    </main>
  );
}
