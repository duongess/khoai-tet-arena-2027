"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";

import { Camera } from "../lib/camera";
import { CAMERA_SMOOTHING } from "../lib/balance";
import { detectAbsorptions, EffectsManager } from "../lib/effects";
import { Fireworks } from "../lib/fireworks";
import { ArenaRenderer, SnapshotInterpolator } from "../lib/renderer";
import type { GameSnapshot } from "../lib/types";

export interface ArenaCanvasProps {
  snapshot: GameSnapshot | null;
  snapshotRef?: RefObject<GameSnapshot | null>;
  mapW: number;
  mapH: number;
  followSessionId?: string | null;
  fullMap?: boolean;
  useCustomAssets?: boolean;
  className?: string;
}

const EMPTY_SNAPSHOT: GameSnapshot = {
  type: "state", phase: "lobby", botCount: 0, timeLeft: 0, countdownLeft: 0, worldTimeMs: 0,
  foods: [], pickups: [], npcs: [], players: [], airdrop: null,
};
const SNAPSHOT_INTERVAL_MS = 1000 / 30;

/** Fits the backing canvas to its CSS size and keeps one render loop per mount. */
export default function ArenaCanvas({
  snapshot, snapshotRef, mapW, mapH, followSessionId, fullMap = false,
  useCustomAssets = false, className = "",
}: ArenaCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<ArenaRenderer | null>(null);
  const latest = useRef({ snapshot, snapshotRef, mapW, mapH, followSessionId, fullMap });
  latest.current = { snapshot, snapshotRef, mapW, mapH, followSessionId, fullMap };

  useEffect(() => {
    rendererRef.current?.setCustomAssetsEnabled(useCustomAssets);
  }, [useCustomAssets]);

  useEffect(() => {
    rendererRef.current?.setPaperSize(mapW, mapH);
  }, [mapW, mapH]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new ArenaRenderer(canvas, { useCustomAssets, mapW, mapH });
    const context2d = canvas.getContext("2d");
    rendererRef.current = renderer;
    const camera = new Camera(mapW / 2, mapH / 2);
    const effects = new EffectsManager();
    const fireworks = new Fireworks();
    const interpolator = new SnapshotInterpolator();
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let frameId = 0;
    let previousTime = 0;
    let currentSnapshot: GameSnapshot | null = null;
    let previousSnapshot: GameSnapshot | null = null;
    let transitionStartedAt = 0;
    let transitionDurationMs = SNAPSHOT_INTERVAL_MS;
    let pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);

    const resize = () => {
      const bounds = canvas.getBoundingClientRect();
      pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
      const width = Math.max(1, Math.round(bounds.width * pixelRatio));
      const height = Math.max(1, Math.round(bounds.height * pixelRatio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    };

    const frame = (time: number) => {
      frameId = window.requestAnimationFrame(frame);
      const dt = previousTime ? Math.min((time - previousTime) / 1000, 0.1) : 1 / 60;
      previousTime = time;
      const { snapshot, snapshotRef: source, mapW: worldW, mapH: worldH, followSessionId: playerId, fullMap: showAll } = latest.current;
      const incoming = source ? source.current : snapshot;
      const alpha = Math.min(1, (time - transitionStartedAt) / transitionDurationMs);
      let state = interpolator.blend(alpha) ?? EMPTY_SNAPSHOT;
      if (incoming !== currentSnapshot) {
        if (incoming?.phase !== currentSnapshot?.phase) {
          effects.clear();
          fireworks.clear();
        }
        if (incoming?.phase === "playing" && currentSnapshot?.phase === "playing" &&
            incoming.worldTimeMs > currentSnapshot.worldTimeMs) {
          effects.addAbsorptions(detectAbsorptions(currentSnapshot, incoming));
        }
        previousSnapshot = incoming && incoming.phase === currentSnapshot?.phase &&
          incoming.worldTimeMs >= (currentSnapshot?.worldTimeMs ?? 0) ? state : null;
        const worldElapsedMs = incoming && currentSnapshot
          ? incoming.worldTimeMs - currentSnapshot.worldTimeMs : SNAPSHOT_INTERVAL_MS;
        transitionDurationMs = Math.max(SNAPSHOT_INTERVAL_MS,
          Math.min(100, worldElapsedMs));
        currentSnapshot = incoming;
        interpolator.set(previousSnapshot, currentSnapshot);
        transitionStartedAt = time;
        state = interpolator.blend(0) ?? EMPTY_SNAPSHOT;
      }
      if (worldW <= 0 || worldH <= 0) return;
      const width = canvas.width;
      const height = canvas.height;
      const fitZoom = Math.min((width - 48) / worldW, (height - 48) / worldH);
      const player = state.players.find((entry) => entry.sessionId === playerId);
      if (state.phase === "lobby" || state.phase === "countdown" || showAll || !player?.cells.length) {
        camera.followInterpolated(worldW / 2, worldH / 2);
        camera.setZoom(Math.max(0.01, fitZoom));
      } else {
        let totalMass = 0;
        let weightedX = 0;
        let weightedY = 0;
        for (const cell of player.cells) {
          totalMass += cell.mass;
          weightedX += cell.x * cell.mass;
          weightedY += cell.y * cell.mass;
        }
        const centerX = weightedX / (totalMass || 1);
        const centerY = weightedY / (totalMass || 1);
        let spread = 0;
        for (const cell of player.cells) {
          spread = Math.max(spread,
            Math.hypot(cell.x - centerX, cell.y - centerY) + Math.sqrt(cell.mass) * 2.2);
        }
        const desiredZoom = Math.min(1.4 * pixelRatio,
          Math.max(0.45 * pixelRatio, Math.min(width, height) / (2 * (spread + 170))));
        camera.followInterpolated(centerX, centerY);
        camera.setZoom(camera.zoom + (desiredZoom - camera.zoom) * (1 - Math.exp(-CAMERA_SMOOTHING.zoom * dt)));
      }
      camera.update(dt);
      effects.update(dt, state);
      const visibleState = state.phase === "lobby" ? EMPTY_SNAPSHOT : state;
      renderer.render(visibleState, camera, worldW, worldH, effects,
        showAll || state.phase !== "playing" ? null : playerId);
      if (state.phase === "ended" && !reducedMotion && context2d) {
        fireworks.draw(context2d, width, height, dt);
      }
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    window.addEventListener("resize", resize);
    frameId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("resize", resize);
      observer.disconnect();
      rendererRef.current = null;
    };
    // The latest ref keeps snapshot updates out of the render-loop lifecycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      style={{ display: "block", width: "100%", height: "100%" }}
      role="img"
      aria-label={fullMap ? "Full arena view" : "Arena view following your cells"}
    />
  );
}
