"use client";

import { useEffect, useRef } from "react";

import { Camera } from "../lib/camera";
import { ArenaRenderer } from "../lib/renderer";
import type { GameSnapshot } from "../lib/types";

export interface ArenaCanvasProps {
  snapshot: GameSnapshot | null;
  mapW: number;
  mapH: number;
  followSessionId?: string | null;
  fullMap?: boolean;
  useCustomAssets?: boolean;
  className?: string;
}

const EMPTY_SNAPSHOT: GameSnapshot = {
  type: "state", phase: "lobby", timeLeft: 0,
  foods: [], pickups: [], npcs: [], players: [], airdrop: null,
};

/** Fits the backing canvas to its CSS size and keeps one render loop per mount. */
export default function ArenaCanvas({
  snapshot, mapW, mapH, followSessionId, fullMap = false,
  useCustomAssets = false, className = "",
}: ArenaCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<ArenaRenderer | null>(null);
  const latest = useRef({ snapshot, mapW, mapH, followSessionId, fullMap });
  latest.current = { snapshot, mapW, mapH, followSessionId, fullMap };

  useEffect(() => {
    rendererRef.current?.setCustomAssetsEnabled(useCustomAssets);
  }, [useCustomAssets]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new ArenaRenderer(canvas, { useCustomAssets });
    rendererRef.current = renderer;
    const camera = new Camera(mapW / 2, mapH / 2);
    let frameId = 0;
    let previousTime = 0;

    const resize = () => {
      const bounds = canvas.getBoundingClientRect();
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(bounds.width * pixelRatio));
      const height = Math.max(1, Math.round(bounds.height * pixelRatio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    };

    const frame = (time: number) => {
      frameId = window.requestAnimationFrame(frame);
      if (previousTime && time - previousTime < 1000 / 30) return;
      const dt = previousTime ? Math.min((time - previousTime) / 1000, 0.1) : 1 / 30;
      previousTime = time;
      const { snapshot: state, mapW: worldW, mapH: worldH, followSessionId: playerId, fullMap: showAll } = latest.current;
      if (worldW <= 0 || worldH <= 0) return;
      const width = canvas.width;
      const height = canvas.height;
      const fitZoom = Math.min((width - 48) / worldW, (height - 48) / worldH);
      const player = state?.players.find((entry) => entry.sessionId === playerId);
      if (showAll || !player?.cells.length) {
        camera.setTarget(worldW / 2, worldH / 2);
        camera.setZoom(Math.max(0.01, fitZoom));
      } else {
        const totalMass = player.cells.reduce((sum, cell) => sum + cell.mass, 0) || 1;
        const centerX = player.cells.reduce((sum, cell) => sum + cell.x * cell.mass, 0) / totalMass;
        const centerY = player.cells.reduce((sum, cell) => sum + cell.y * cell.mass, 0) / totalMass;
        const spread = Math.max(...player.cells.map((cell) =>
          Math.hypot(cell.x - centerX, cell.y - centerY) + Math.sqrt(cell.mass) * 2.2,
        ));
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        const desiredZoom = Math.min(1.4 * pixelRatio,
          Math.max(0.45 * pixelRatio, Math.min(width, height) / (2 * (spread + 170))));
        camera.setTarget(centerX, centerY);
        camera.setZoom(camera.zoom + (desiredZoom - camera.zoom) * (1 - Math.exp(-6 * dt)));
      }
      camera.update(dt);
      renderer.render(state ?? EMPTY_SNAPSHOT, camera, worldW, worldH);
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
