import rough from "roughjs";
import type { RoughCanvas } from "roughjs/bin/canvas";
import type { Drawable, Options } from "roughjs/bin/core";

import type { Camera } from "./camera";
import { guideEntry, guideKeyForPickup } from "./arenaGuide.ts";
import type { ArenaGuideKey } from "./arenaGuide.ts";
import type { EffectsManager } from "./effects";
import type { CellDTO, GameSnapshot, NpcDTO, PickupDTO, PlayerDTO } from "./types";

type AssetKind = "food" | "cell" | "pickup" | "npc";
const ASSET_KINDS: AssetKind[] = ["food", "cell", "pickup", "npc"];
const MASS_RADIUS = 2.2;
const SPRITE_SCALE = 2;
const SPRITE_PADDING = 12;
const CELL_RADIUS_BUCKET = 10;
const CELL_SEED_VARIANTS = 4;
const CELL_BOIL_INTERVAL_MS = 140;
const CELL_MOTION_THRESHOLD = 0.35;
const MAX_CACHED_SPRITES = 768;
const MAX_CACHED_SPRITE_BYTES = 24 * 1024 * 1024;
const MAX_PAPER_PIXELS = 3_840_000;
const VIEW_PADDING = 24;
const PICKUP_STAMP_RADIUS = 24;
const NPC_STAMP_RADIUS = 22;
const PAPER = "#F8F6F1";
const CENTER_ART_W = 780;
const CENTER_ART_H = 465;
const FOOD_TIERS = ["small", "medium", "large", "bonus"] as const;
const FOOD_MARKER_COLORS = ["#F67F89", "#F6A775", "#EEC95B", "#9BD69A", "#83C9DA", "#BC9BE5"] as const;
const FOOD_RADIUS: Record<string, number> = {
  small: Math.sqrt(4) * MASS_RADIUS,
  medium: Math.sqrt(16) * MASS_RADIUS,
  large: Math.sqrt(36) * MASS_RADIUS,
  bonus: Math.sqrt(20) * MASS_RADIUS,
};
const FOOD_PENCIL = "rgba(64, 68, 74, 0.54)";
const FOOD_COLOR_BUCKET_CACHE = new Map<string, number>();
const INK_COLORS: Record<string, string> = {
  "#E76F51": "#D95338", "#2A9D8F": "#168C80", "#E9C46A": "#BD8315",
  "#6C5CE7": "#6249D4", "#F4A261": "#D7781E", "#457B9D": "#366F9D",
  "#E63946": "#D92D3E",
};

const inkColor = (color: string) => INK_COLORS[color.toUpperCase()] ?? color;

function markerFill(color: string, alpha = 0.65): string {
  const hex = color.replace("#", "");
  if (!/^[\da-f]{6}$/i.test(hex)) return color;
  return `rgba(${parseInt(hex.slice(0, 2), 16)}, ${parseInt(hex.slice(2, 4), 16)}, ${parseInt(hex.slice(4, 6), 16)}, ${alpha})`;
}
const FOOD_MARKER_FILLS = FOOD_MARKER_COLORS.map((color) => markerFill(color, 0.70));
const FOOD_SPRITE_KEYS = Object.fromEntries(FOOD_TIERS.map((tier) =>
  [tier, FOOD_MARKER_COLORS.map((_, bucket) => `food:${tier}:${bucket}`)])) as Record<string, string[]>;
const FOOD_OUTLINE_KEYS = Object.fromEntries(FOOD_TIERS.map((tier) =>
  [tier, `food-outline:${tier}`])) as Record<string, string>;

function foodColorBucket(color: string): number {
  const cached = FOOD_COLOR_BUCKET_CACHE.get(color);
  if (cached !== undefined) return cached;
  const hex = color.replace("#", "");
  if (!/^[\da-f]{6}$/i.test(hex)) return 2;
  const red = parseInt(hex.slice(0, 2), 16) / 255;
  const green = parseInt(hex.slice(2, 4), 16) / 255;
  const blue = parseInt(hex.slice(4, 6), 16) / 255;
  const high = Math.max(red, green, blue);
  const spread = high - Math.min(red, green, blue);
  if (spread < 0.08) return 2;
  const hue = high === red ? (green - blue) / spread
    : high === green ? (blue - red) / spread + 2 : (red - green) / spread + 4;
  const bucket = Math.round((hue + 6) % 6) % FOOD_MARKER_COLORS.length;
  FOOD_COLOR_BUCKET_CACHE.set(color, bucket);
  return bucket;
}

function stableSeed(id: number, salt: number): number {
  return ((Math.imul(id, 0x9e3779b1) ^ salt) >>> 0) || 1;
}

function paperRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

const lerp = (from: number, to: number, alpha: number) => from + (to - from) * alpha;

type SketchGeometry = "circle" | "diamond" | "ghost" | "hexagon" | "octagon";

interface SketchSprite {
  canvas: HTMLCanvasElement;
  size: number;
  bytes: number;
}

interface CellBoilState {
  x: number;
  y: number;
  variantIndex: number;
  lastSeenRender: number;
}

/** Blend positions by stable entity ID without delaying births, deaths, or match transitions. */
export function interpolateSnapshot(previous: GameSnapshot | null, current: GameSnapshot, alpha: number): GameSnapshot {
  const interpolator = new SnapshotInterpolator();
  interpolator.set(previous, current);
  return interpolator.blend(alpha) ?? current;
}

/** Reuse blended entity objects between animation frames of the same snapshot. */
export class SnapshotInterpolator {
  private current: GameSnapshot | null = null;
  private previous: GameSnapshot | null = null;
  private oldCells: (CellDTO | null)[][] = [];
  private oldNpcs: (NpcDTO | null)[] = [];
  private output: GameSnapshot | null = null;

  set(previous: GameSnapshot | null, current: GameSnapshot | null): void {
    this.previous = previous?.phase === current?.phase ? previous : null;
    this.current = current;
    this.output = null;
    this.oldCells = [];
    this.oldNpcs = [];
    if (!this.previous || !current) return;

    const oldPlayers = new Map<string, PlayerDTO>();
    for (const player of this.previous.players) oldPlayers.set(player.sessionId, player);
    const oldNpcs = new Map<number, NpcDTO>();
    for (const npc of this.previous.npcs) oldNpcs.set(npc.id, npc);
    for (const player of current.players) {
      const oldPlayer = oldPlayers.get(player.sessionId);
      if (!oldPlayer) {
        this.oldCells.push([]);
        continue;
      }
      const cells = new Map<number, CellDTO>();
      for (const cell of oldPlayer.cells) cells.set(cell.id, cell);
      this.oldCells.push(player.cells.map((cell) => cells.get(cell.id) ?? null));
    }
    this.oldNpcs = current.npcs.map((npc) => {
      const old = oldNpcs.get(npc.id);
      return old?.kind === npc.kind ? old : null;
    });
  }

  blend(alpha: number): GameSnapshot | null {
    const current = this.current;
    if (!current || !this.previous || !Number.isFinite(alpha) || alpha >= 1) return current;
    const blend = Math.max(0, alpha);
    if (!this.output) {
      this.output = {
        ...current,
        players: current.players.map((player, index) => {
          if (!this.oldCells[index].length) return player;
          return { ...player, cells: player.cells.map((cell, cellIndex) =>
            this.oldCells[index][cellIndex] ? { ...cell } : cell) };
        }),
        npcs: current.npcs.map((npc, index) => this.oldNpcs[index] ? { ...npc } : npc),
      };
    }
    for (let i = 0; i < current.players.length; i += 1) {
      const oldCells = this.oldCells[i];
      const currentCells = current.players[i].cells;
      const blendedCells = this.output.players[i].cells;
      for (let j = 0; j < currentCells.length; j += 1) {
        const old = oldCells[j];
        if (!old) continue;
        const cell = currentCells[j];
        const blended = blendedCells[j];
        blended.x = lerp(old.x, cell.x, blend);
        blended.y = lerp(old.y, cell.y, blend);
        blended.mass = lerp(old.mass, cell.mass, blend);
        blended.effectiveRadius = lerp(old.effectiveRadius, cell.effectiveRadius, blend);
      }
    }
    for (let i = 0; i < current.npcs.length; i += 1) {
      const old = this.oldNpcs[i];
      if (!old) continue;
      const npc = current.npcs[i];
      const blended = this.output.npcs[i];
      blended.x = lerp(old.x, npc.x, blend);
      blended.y = lerp(old.y, npc.y, blend);
    }
    return this.output;
  }
}

export interface RendererOptions {
  useCustomAssets?: boolean;
  mapW?: number;
  mapH?: number;
}

/** World drawing with one cached paper texture and optional local image assets. */
export class ArenaRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly sketch: RoughCanvas;
  private readonly paperCanvas: HTMLCanvasElement;
  private readonly centerCanvas: HTMLCanvasElement;
  private readonly shapeCache = new Map<string, SketchSprite>();
  private readonly foodSprites = new Map<string, SketchSprite>();
  private readonly cellBoilStates = new Map<number, CellBoilState>();
  private readonly npcStateTimes = new Map<number, { state: string; at: number }>();
  private readonly npcEventTimes = new Map<number, { atMs: number; at: number }>();
  private readonly npcHeadings = new Map<number, number>();
  private readonly shellSpin = new Map<number, { angle: number; at: number }>();
  private shapeCacheBytes = 0;
  private renderCount = 0;
  private borderShapes: Drawable[] = [];
  private paperW = 0;
  private paperH = 0;
  private centerScale = 0;
  private goatIcon: HTMLCanvasElement | null = null;
  private viewLeft = 0;
  private viewTop = 0;
  private viewRight = 0;
  private viewBottom = 0;
  private useCustomAssets = false;
  private readonly assets: Partial<Record<AssetKind, HTMLImageElement>> = {};

  constructor(canvas: HTMLCanvasElement, options: RendererOptions = {}) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context is unavailable");
    this.canvas = canvas;
    this.ctx = ctx;
    this.sketch = rough.canvas(canvas);
    this.paperCanvas = document.createElement("canvas");
    this.centerCanvas = document.createElement("canvas");
    this.setPaperSize(options.mapW ?? 3600, options.mapH ?? 2400);
    this.prebakeFoodSprites();
    this.setCustomAssetsEnabled(options.useCustomAssets ?? false);
    this.loadGoatIcon();
  }

  /** Remove the light checkerboard baked into the supplied icon once after loading. */
  private loadGoatIcon(): void {
    if (typeof Image === "undefined") return;
    const image = new Image();
    image.onload = () => {
      const icon = document.createElement("canvas");
      icon.width = image.naturalWidth;
      icon.height = image.naturalHeight;
      const iconCtx = icon.getContext("2d");
      if (!iconCtx) return;
      iconCtx.drawImage(image, 0, 0);
      const pixels = iconCtx.getImageData(0, 0, icon.width, icon.height);
      for (let i = 0; i < pixels.data.length; i += 4) {
        const brightness = pixels.data[i] * 0.2126 + pixels.data[i + 1] * 0.7152 + pixels.data[i + 2] * 0.0722;
        pixels.data[i + 3] = Math.max(0, Math.min(255, (190 - brightness) * 3));
      }
      iconCtx.putImageData(pixels, 0, 0);
      this.goatIcon = icon;
      this.buildCenterDecoration(this.paperW, this.paperH);
    };
    image.src = "/tet-goat.png";
  }

  /** Rebuild when the map size changes or the offscreen canvas is reset. */
  setPaperSize(mapW: number, mapH: number): void {
    const width = Math.max(1, Math.round(mapW));
    const height = Math.max(1, Math.round(mapH));
    const resolution = Math.min(1, Math.sqrt(MAX_PAPER_PIXELS / (width * height)));
    const bitmapW = Math.max(1, Math.round(width * resolution));
    const bitmapH = Math.max(1, Math.round(height * resolution));
    const paper = this.paperCanvas;
    if (width === this.paperW && height === this.paperH &&
        paper.width === bitmapW && paper.height === bitmapH &&
        this.centerCanvas.width === CENTER_ART_W && this.centerCanvas.height === CENTER_ART_H) return;
    this.paperW = width;
    this.paperH = height;
    this.buildCenterDecoration(width, height);
    paper.width = bitmapW;
    paper.height = bitmapH;
    const ctx = paper.getContext("2d");
    if (!ctx) throw new Error("Paper canvas 2D context is unavailable");
    ctx.scale(bitmapW / width, bitmapH / height);
    const random = paperRandom(width * 31 + height);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, width, height);

    // Wide translucent radial washes suggest small hills and valleys in the sheet.
    for (let i = 0; i < 22; i += 1) {
      const x = random() * width;
      const y = random() * height;
      const radius = 90 + random() * 280;
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, i % 2 ? "rgba(255,255,255,0.20)" : "rgba(110,93,68,0.075)");
      gradient.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }

    // Horizontal notebook ruling is cached beneath the world-space marks.
    ctx.strokeStyle = "rgba(114,139,164,0.36)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let y = 48; y < height; y += 38) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
    }
    ctx.stroke();

    for (let i = 0; i < 18; i += 1) {
      const x = random() * width;
      const y = random() * height;
      const length = 80 + random() * 230;
      const angle = random() * Math.PI * 2;
      const dx = Math.cos(angle) * length;
      const dy = Math.sin(angle) * length;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + dx * 0.55 + 12, y + dy * 0.35 - 8, x + dx, y + dy);
      ctx.strokeStyle = "rgba(104,90,74,0.055)";
      ctx.lineWidth = 3 + random() * 5;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + 3, y - 3);
      ctx.quadraticCurveTo(x + dx * 0.55 + 15, y + dy * 0.35 - 11, x + dx + 3, y + dy - 3);
      ctx.strokeStyle = "rgba(255,255,255,0.24)";
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    for (let i = 0, count = Math.round(width * height / 600); i < count; i += 1) {
      ctx.fillStyle = i % 3 ? "rgba(92,77,59,0.035)" : "rgba(255,255,255,0.27)";
      const size = 0.5 + random() * 1.5;
      ctx.fillRect(random() * width, random() * height, size, size);
    }

    const paperSketch = rough.canvas(paper);
    ctx.save();
    try {
      ctx.globalAlpha = 0.3;
      const outerBorder = paperSketch.rectangle(4, 4, width - 8, height - 8, {
        seed: 2701, stroke: "#783038", strokeWidth: 5.2,
        roughness: 1.9, bowing: 0.32, maxRandomnessOffset: 4,
        disableMultiStroke: false,
      });
      const innerBorder = paperSketch.rectangle(12, 12, width - 24, height - 24, {
        seed: 2702, stroke: "#81562E", strokeWidth: 2.2,
        roughness: 1.9, bowing: 0.35, maxRandomnessOffset: 3.2,
        disableMultiStroke: false,
      });
      this.borderShapes = [outerBorder, innerBorder];
    } finally {
      ctx.restore();
    }
  }

  /** Cache the supplied goat icon and hand-drawn year at a fixed world-space size. */
  private buildCenterDecoration(mapW: number, mapH: number): void {
    const canvas = this.centerCanvas;
    canvas.width = CENTER_ART_W;
    canvas.height = CENTER_ART_H;
    this.centerScale = Math.min(1, mapW / 1000, mapH / 700);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Center decoration canvas 2D context is unavailable");
    ctx.strokeStyle = "rgba(145,85,54,0.42)";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (this.goatIcon) {
      ctx.save();
      ctx.globalAlpha = 0.48;
      ctx.drawImage(this.goatIcon, 185, 140, 440, 525, 225, -5, 330, 300);
      ctx.restore();
    } else {
      // Keep a sketch visible until the bundled icon finishes loading.
      ctx.save();
      ctx.translate(CENTER_ART_W / 2, 0);
      ctx.scale(2.3, 1.65);
      ctx.translate(-300, 0);
      ctx.beginPath();
      ctx.moveTo(277, 86);
      ctx.bezierCurveTo(257, 65, 243, 39, 258, 25);
      ctx.bezierCurveTo(268, 16, 277, 35, 274, 46);
      ctx.moveTo(323, 86);
      ctx.bezierCurveTo(343, 65, 357, 39, 342, 25);
      ctx.bezierCurveTo(332, 16, 323, 35, 326, 46);
      ctx.moveTo(278, 78);
      ctx.quadraticCurveTo(260, 69, 248, 81);
      ctx.quadraticCurveTo(264, 95, 280, 91);
      ctx.moveTo(322, 78);
      ctx.quadraticCurveTo(340, 69, 352, 81);
      ctx.quadraticCurveTo(336, 95, 320, 91);
      ctx.moveTo(279, 77);
      ctx.bezierCurveTo(274, 99, 281, 123, 300, 137);
      ctx.bezierCurveTo(319, 123, 326, 99, 321, 77);
      ctx.moveTo(287, 104);
      ctx.lineTo(291, 105);
      ctx.moveTo(309, 105);
      ctx.lineTo(313, 104);
      ctx.moveTo(295, 118);
      ctx.quadraticCurveTo(300, 121, 305, 118);
      ctx.moveTo(293, 131);
      ctx.quadraticCurveTo(297, 149, 300, 154);
      ctx.quadraticCurveTo(303, 149, 307, 131);
      ctx.stroke();
      ctx.restore();
    }

    // Uneven pen strokes keep the numerals independent of font loading.
    ctx.save();
    ctx.translate(CENTER_ART_W / 2, 113);
    ctx.scale(1.38, 1.2);
    ctx.translate(-300, 0);
    ctx.lineWidth = 10;
    for (const offset of [64, 304]) {
      ctx.save();
      ctx.translate(offset, 0);
      ctx.beginPath();
      ctx.moveTo(9, 191);
      ctx.bezierCurveTo(14, 159, 73, 157, 83, 184);
      ctx.bezierCurveTo(98, 209, 46, 228, 9, 267);
      ctx.quadraticCurveTo(45, 263, 90, 265);
      ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.moveTo(222, 168);
    ctx.bezierCurveTo(157, 158, 160, 255, 221, 267);
    ctx.bezierCurveTo(280, 278, 281, 178, 222, 168);
    ctx.moveTo(426, 174);
    ctx.quadraticCurveTo(470, 170, 516, 174);
    ctx.quadraticCurveTo(481, 212, 460, 267);
    ctx.stroke();
    ctx.restore();
  }

  /** Keep the paper marks legible after the cached sheet is scaled or invalidated. */
  private drawPaperDetails(mapW: number, mapH: number, zoom: number, snapshot: GameSnapshot,
    drawWorldRuling: boolean): void {
    const { ctx } = this;
    const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    ctx.save();
    try {
      ctx.globalAlpha = 1;
      if (drawWorldRuling) {
        ctx.strokeStyle = "rgba(91,117,147,0.42)";
        ctx.lineWidth = Math.max(1.5, 1.5 / scale);
        ctx.beginPath();
        for (let y = 48; y < mapH; y += 38) {
          ctx.moveTo(0, y + 0.5);
          ctx.lineTo(mapW, y + 0.5);
        }
        ctx.stroke();
      }

      const artW = CENTER_ART_W * this.centerScale;
      const artH = CENTER_ART_H * this.centerScale;
      ctx.drawImage(this.centerCanvas, mapW / 2 - artW / 2,
        mapH / 2 - 275 * this.centerScale, artW, artH);
      const prestart = snapshot.phase === "countdown";
      const remaining = prestart ? snapshot.countdownLeft : snapshot.timeLeft;
      const safeRemaining = Number.isFinite(remaining) ? Math.max(0, remaining) : 0;
      const seconds = Math.ceil(safeRemaining);
      const finalMinute = snapshot.phase === "playing" && safeRemaining > 0 && safeRemaining <= 60;
      const timer = prestart || finalMinute ? String(seconds) :
        `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
      const timerX = mapW / 2;
      const timerY = mapH / 2 + 230 * this.centerScale;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `${Math.round(100 * this.centerScale)}px "Patrick Hand", "Comic Sans MS", cursive`;
      if (prestart || finalMinute) {
        const beat = Math.pow(Math.max(0, 1 - (seconds - safeRemaining)), 4);
        const urgency = finalMinute ? (61 - seconds) / 60 : 1;
        const lastThree = seconds <= 3;
        const lastTen = seconds <= 10;
        const pop = prestart ? (lastThree ? 0.35 : 0.075) :
          lastThree ? 0.24 : lastTen ? 0.15 : 0.035 + 0.055 * urgency;
        const size = 1 + pop * beat;
        const wobble = lastThree ? Math.sin((1 - beat) * 18) * 0.035 * beat : 0;
        ctx.save();
        ctx.translate(timerX, timerY);
        ctx.rotate(wobble);
        ctx.scale(size, size);
        ctx.fillStyle = lastThree ? "rgba(154,39,39,0.86)" :
          prestart ? "rgba(169,74,34,0.66)" :
          `rgba(165,${Math.round(80 - 28 * urgency)},42,${(0.46 + 0.3 * urgency).toFixed(2)})`;
        if (lastThree) {
          ctx.shadowColor = "rgba(207,136,40,0.42)";
          ctx.shadowBlur = 12 * beat;
        }
        ctx.fillText(timer, 0, 0);
        ctx.restore();
      } else {
        ctx.fillStyle = "rgba(145,85,54,0.42)";
        ctx.fillText(timer, timerX, timerY);
      }

      for (const border of this.borderShapes) {
        for (const path of border.sets) {
          if (path.type !== "path") continue;
          ctx.save();
          ctx.strokeStyle = border.options.stroke;
          ctx.lineWidth = Math.max(border.options.strokeWidth, 3 / scale);
          ctx.beginPath();
          for (const op of path.ops) {
            switch (op.op) {
              case "move": ctx.moveTo(op.data[0], op.data[1]); break;
              case "lineTo": ctx.lineTo(op.data[0], op.data[1]); break;
              case "bcurveTo": ctx.bezierCurveTo(...(op.data as [number, number, number, number, number, number])); break;
            }
          }
          ctx.stroke();
          ctx.restore();
        }
      }
    } finally {
      ctx.restore();
    }
  }

  /** Looks only under /custom-assets/; missing images fall back to geometry. */
  setCustomAssetsEnabled(enabled: boolean): void {
    this.useCustomAssets = enabled;
    if (!enabled || typeof Image === "undefined") return;
    for (const kind of ASSET_KINDS) {
      if (this.assets[kind]) continue;
      const image = new Image();
      image.src = `/custom-assets/${kind}.png`;
      this.assets[kind] = image;
    }
  }

  render(snapshot: GameSnapshot, camera: Camera, mapW: number, mapH: number,
    effects?: EffectsManager, viewerSessionId?: string | null, showWorldRuling = false): void {
    const { ctx, canvas } = this;
    const width = canvas.width;
    const height = canvas.height;
    const viewer = viewerSessionId
      ? snapshot.players.find((player) => player.sessionId === viewerSessionId) : undefined;
    this.setPaperSize(mapW, mapH);
    const halfViewW = width / (2 * camera.zoom) + VIEW_PADDING;
    const halfViewH = height / (2 * camera.zoom) + VIEW_PADDING;
    this.viewLeft = camera.x - halfViewW;
    this.viewRight = camera.x + halfViewW;
    this.viewTop = camera.y - halfViewH;
    this.viewBottom = camera.y + halfViewH;
    ctx.save();
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#EAE4D8";
      ctx.fillRect(0, 0, width, height);
      camera.applyTransform(ctx, width, height);
      effects?.applyCameraShake(ctx, camera.zoom);
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, mapW, mapH);
      let paperUnavailable = false;
      try {
        ctx.drawImage(this.paperCanvas, 0, 0, mapW, mapH);
      } catch (error) {
        // The world-space marks still render when a browser discards the cached canvas.
        if (!(error instanceof DOMException) || error.name !== "InvalidStateError") throw error;
        paperUnavailable = true;
      }
      this.drawPaperDetails(mapW, mapH, camera.zoom, snapshot, paperUnavailable || showWorldRuling);

      let largestCellMass = 0;
      for (const cell of viewer?.cells ?? []) largestCellMass = Math.max(largestCellMass, cell.mass);
      for (const food of snapshot.foods) {
        const radius = Math.sqrt(Math.max(0, food.mass)) * MASS_RADIUS;
        if (!this.isVisible(food.x, food.y, radius)) continue;
        const dimmed = viewer?.cells.length && largestCellMass < (food.minCellMass ?? 0);
        if (dimmed) {
          ctx.save();
          ctx.globalAlpha *= 0.24;
        }
        const hasAsset = this.drawAsset("food", food.x, food.y, radius);
        this.drawFood(food.tier === "small" && food.mass !== 4 ? "bonus" : food.tier,
          food.color, food.x, food.y, radius, hasAsset);
        if (dimmed) ctx.restore();
      }

      for (const pickup of snapshot.pickups) {
        if (!this.isVisible(pickup.x, pickup.y, PICKUP_STAMP_RADIUS + 5)) continue;
        const hasAsset = this.drawAsset("pickup", pickup.x, pickup.y, PICKUP_STAMP_RADIUS);
        this.drawPickup(pickup, hasAsset);
      }

      for (const npc of snapshot.npcs) {
        if (!this.isVisible(npc.x, npc.y, NPC_STAMP_RADIUS + 5)) continue;
        const hasAsset = this.drawAsset("npc", npc.x, npc.y, NPC_STAMP_RADIUS);
        const ownerColor = snapshot.players.find((player) =>
          player.sessionId === npc.ownerId)?.color;
        this.drawNpc(npc, hasAsset, ownerColor);
      }
      for (const id of this.npcStateTimes.keys()) {
        if (!snapshot.npcs.some((npc) => npc.id === id)) {
          this.npcStateTimes.delete(id);
          this.npcEventTimes.delete(id);
          this.npcHeadings.delete(id);
          this.shellSpin.delete(id);
        }
      }

      const boilTick = Math.floor(Date.now() / CELL_BOIL_INTERVAL_MS);
      const renderCount = ++this.renderCount;
      for (const player of snapshot.players) this.drawPlayer(player, boilTick, renderCount, snapshot.worldTimeMs);
      for (const [id, state] of this.cellBoilStates) {
        if (state.lastSeenRender !== renderCount) this.cellBoilStates.delete(id);
      }
      effects?.draw(ctx);
    } finally {
      ctx.restore();
    }
    if (snapshot.airdrop && snapshot.airdrop.timeLeft > 0) {
      this.drawAirdropCue(snapshot.airdrop, camera, width, height, viewer);
    }
  }

  private drawAirdropCue(drop: NonNullable<GameSnapshot["airdrop"]>, camera: Camera,
    width: number, height: number, viewer?: PlayerDTO): void {
    const { ctx, canvas } = this;
    const uiScale = canvas.clientWidth ? width / canvas.clientWidth : 1;
    const x = (drop.x - camera.x) * camera.zoom + width / 2;
    const y = (drop.y - camera.y) * camera.zoom + height / 2;
    const radius = drop.radius * camera.zoom;
    const nearestX = Math.max(0, Math.min(width, x));
    const nearestY = Math.max(0, Math.min(height, y));
    const visible = Math.hypot(x - nearestX, y - nearestY) <= radius;
    const inset = 38 * uiScale;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (visible) {
      ctx.font = `bold ${16 * uiScale}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 4 * uiScale;
      ctx.strokeStyle = PAPER;
      ctx.fillStyle = "#8A6412";
      const labelX = Math.max(inset, Math.min(width - inset, x));
      const labelY = Math.max(inset, Math.min(height - inset, y));
      const label = `${Math.ceil(drop.timeLeft)}s`;
      ctx.strokeText(label, labelX, labelY);
      ctx.fillText(label, labelX, labelY);
    } else {
      let cueX: number;
      let cueY: number;
      let angle: number;
      if (viewer?.cells.length) {
        const totalMass = viewer.cells.reduce((sum, cell) => sum + Math.max(0, cell.mass), 0);
        const centerX = totalMass > 0
          ? viewer.cells.reduce((sum, cell) => sum + cell.x * Math.max(0, cell.mass), 0) / totalMass
          : viewer.cells.reduce((sum, cell) => sum + cell.x, 0) / viewer.cells.length;
        const centerY = totalMass > 0
          ? viewer.cells.reduce((sum, cell) => sum + cell.y * Math.max(0, cell.mass), 0) / totalMass
          : viewer.cells.reduce((sum, cell) => sum + cell.y, 0) / viewer.cells.length;
        const groupX = (centerX - camera.x) * camera.zoom + width / 2;
        const groupY = (centerY - camera.y) * camera.zoom + height / 2;
        angle = Math.atan2(y - groupY, x - groupX);
        const directionX = Math.cos(angle);
        const directionY = Math.sin(angle);
        const outerRadius = viewer.cells.reduce((outer, cell) => Math.max(outer,
          ((cell.x - centerX) * directionX + (cell.y - centerY) * directionY +
            (cell.effectiveRadius ?? Math.sqrt(Math.max(0, cell.mass)) * MASS_RADIUS)) * camera.zoom), 0);
        const orbit = Math.max(outerRadius + 26 * uiScale, 40 * uiScale);
        cueX = groupX + directionX * orbit;
        cueY = groupY + directionY * orbit;
      } else {
        const dx = x - width / 2;
        const dy = y - height / 2;
        const scale = Math.min((width / 2 - inset) / Math.max(Math.abs(dx), 1),
          (height / 2 - inset) / Math.max(Math.abs(dy), 1));
        cueX = width / 2 + dx * scale;
        cueY = height / 2 + dy * scale;
        angle = Math.atan2(dy, dx);
      }
      ctx.translate(cueX, cueY);
      ctx.rotate(angle);
      ctx.strokeStyle = "#E3B128";
      ctx.lineWidth = 4 * uiScale;
      ctx.beginPath();
      ctx.moveTo(-14 * uiScale, -12 * uiScale);
      ctx.lineTo(1 * uiScale, 0);
      ctx.lineTo(-14 * uiScale, 12 * uiScale);
      ctx.stroke();
      ctx.lineWidth = 1.5 * uiScale;
      ctx.beginPath();
      ctx.moveTo(-18 * uiScale, -9 * uiScale);
      ctx.lineTo(-3 * uiScale, 1 * uiScale);
      ctx.stroke();
    }
    ctx.restore();
  }

  private isVisible(x: number, y: number, radius: number): boolean {
    return x + radius >= this.viewLeft && x - radius <= this.viewRight &&
      y + radius >= this.viewTop && y - radius <= this.viewBottom;
  }

  private sketchOptions(radius: number, fill: string, stroke: string, seed: number,
    style: "food" | "cell" | "other"): Options {
    if (style === "food") return {
      seed, fill, stroke, fillStyle: "solid", strokeWidth: 1.05,
      roughness: 0.65, bowing: 0.35, maxRandomnessOffset: 0.65,
      disableMultiStroke: true, disableMultiStrokeFill: true,
    };
    if (style === "cell") {
      const bucket = Math.max(1, Math.round(radius / CELL_RADIUS_BUCKET));
      if (bucket <= 2) return {
        seed, fill, stroke, fillStyle: "cross-hatch",
        strokeWidth: 1.55 + bucket * 0.12, fillWeight: 1.1,
        hachureGap: 7.5 - bucket * 0.4, roughness: 1.2,
        bowing: 0.65, maxRandomnessOffset: 1.45,
        disableMultiStroke: true, disableMultiStrokeFill: true,
      };
      if (bucket <= 7) return {
        seed, fill, stroke, fillStyle: "cross-hatch",
        strokeWidth: 2.2 + bucket * 0.07, fillWeight: 1.45,
        hachureGap: 6.5 - bucket * 0.2, roughness: 1 + bucket * 0.03,
        bowing: 0.7, maxRandomnessOffset: 1.7,
        disableMultiStroke: true, disableMultiStrokeFill: false,
      };
      return {
        seed, fill, stroke, fillStyle: "cross-hatch",
        strokeWidth: 2.9 + Math.log2(bucket / 7) * 0.2, fillWeight: 1.65,
        hachureGap: 3.4 + 12 / (bucket + 8), roughness: 1.35,
        bowing: 0.8, maxRandomnessOffset: 2.1,
        disableMultiStroke: false, disableMultiStrokeFill: false,
      };
    }
    const small = radius < 10;
    return {
      seed, fill, stroke, fillStyle: small ? "hachure" : "cross-hatch",
      strokeWidth: small ? 2.1 : 3.2,
      fillWeight: small ? 1.8 : 1.65,
      hachureGap: small ? 3.3 : Math.max(6.2, Math.min(7.8, radius * 0.2)),
      roughness: 2.25,
      bowing: 1.9,
      maxRandomnessOffset: Math.min(4.5, Math.max(1.2, radius * 0.18)),
      disableMultiStroke: false,
      disableMultiStrokeFill: false,
    };
  }

  private getCachedSketch(key: string, radius: number, fill: string, stroke: string,
    seed: number, geometry: SketchGeometry, style: "food" | "cell" | "other",
    badgeKey?: ArenaGuideKey, alternate = false, badgeColor?: string): SketchSprite {
    const cache = style === "food" ? this.foodSprites : this.shapeCache;
    let sprite = cache.get(key);
    if (sprite && style !== "food") {
      cache.delete(key);
      cache.set(key, sprite);
    } else {
      if (!sprite) {
        const size = Math.ceil(radius + SPRITE_PADDING) * 2;
        const bitmap = document.createElement("canvas");
        bitmap.width = size * SPRITE_SCALE;
        bitmap.height = size * SPRITE_SCALE;
        const bitmapCtx = bitmap.getContext("2d");
        if (!bitmapCtx) throw new Error("Sketch sprite 2D context is unavailable");
        bitmapCtx.scale(SPRITE_SCALE, SPRITE_SCALE);
        bitmapCtx.translate(size / 2, size / 2);
        const npcStamp = badgeKey && guideEntry(badgeKey).group === "npc";
        if (badgeKey && !npcStamp) {
          bitmapCtx.fillStyle = "#293347";
          bitmapCtx.beginPath();
          bitmapCtx.arc(3, 4, radius, 0, Math.PI * 2);
          bitmapCtx.fill();
        }
        if (!npcStamp) {
          const options: Options = badgeKey ? {
            seed, fill, stroke, fillStyle: "solid", strokeWidth: 3.1,
            roughness: 1.05, bowing: 0.5, maxRandomnessOffset: 1.15,
            disableMultiStroke: false, disableMultiStrokeFill: true,
          } : this.sketchOptions(radius, fill, stroke, seed, style);
          let shape: Drawable;
          switch (geometry) {
            case "diamond":
              shape = this.sketch.generator.polygon([[0, -radius], [radius, 0], [0, radius], [-radius, 0]], options);
              break;
            case "ghost":
              shape = this.sketch.generator.path(
                `M 0 ${-radius} C ${radius} ${-radius} ${radius} ${radius * 0.5} ${radius * 0.6} ${radius} L 0 ${radius * 0.6} L ${-radius * 0.6} ${radius} C ${-radius} ${radius * 0.5} ${-radius} ${-radius} 0 ${-radius} Z`,
                options);
              break;
            case "hexagon":
              shape = this.sketch.generator.polygon(this.polygonPoints(radius, 6), options);
              break;
            case "octagon":
              shape = this.sketch.generator.polygon(this.polygonPoints(radius, 8, Math.PI / 8), options);
              break;
            default:
              shape = this.sketch.generator.circle(0, 0, radius * 2, options);
          }
          rough.canvas(bitmap).draw(shape);
        }
        if (badgeKey) this.drawBadgeIcon(bitmapCtx, badgeKey, radius, alternate, badgeColor);
        sprite = { canvas: bitmap, size, bytes: bitmap.width * bitmap.height * 4 };
        if (style === "food") cache.set(key, sprite);
        else if (sprite.bytes <= MAX_CACHED_SPRITE_BYTES) {
          while (cache.size >= MAX_CACHED_SPRITES ||
              this.shapeCacheBytes + sprite.bytes > MAX_CACHED_SPRITE_BYTES) {
            const oldest = cache.keys().next().value;
            if (oldest === undefined) break;
            this.shapeCacheBytes -= cache.get(oldest)!.bytes;
            cache.delete(oldest);
          }
          cache.set(key, sprite);
          this.shapeCacheBytes += sprite.bytes;
        }
      }
    }
    return sprite;
  }

  private drawCachedSketch(key: string, x: number, y: number, radius: number,
    fill: string, stroke: string, seed: number, geometry: SketchGeometry,
    scale = 1, style: "food" | "cell" | "other" = "other",
    badgeKey?: ArenaGuideKey, alternate = false, badgeColor?: string): void {
    const sprite = this.getCachedSketch(key, radius, fill, stroke, seed, geometry, style,
      badgeKey, alternate, badgeColor);
    const drawnSize = sprite.size * scale;
    this.ctx.drawImage(sprite.canvas, x - drawnSize / 2, y - drawnSize / 2, drawnSize, drawnSize);
  }

  /** Paint the same SVG silhouette used by the field guide into an offscreen stamp. */
  private drawBadgeIcon(ctx: CanvasRenderingContext2D, key: ArenaGuideKey,
    radius: number, alternate: boolean, badgeColor?: string): void {
    const entry = guideEntry(key);
    ctx.save();
    if (entry.group === "pickup") {
      ctx.strokeStyle = "#293347";
      ctx.lineWidth = 1.3;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.arc(0, 0, radius - 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (typeof Path2D !== "undefined") {
      const scale = radius * (entry.group === "npc" ? 2 : 1.48) / 40;
      ctx.scale(scale, scale);
      ctx.translate(-20, -20);
      const body = new Path2D(alternate && "alternatePath" in entry ? entry.alternatePath : entry.path);
      ctx.fillStyle = badgeColor ?? entry.color;
      ctx.strokeStyle = "#263143";
      ctx.lineWidth = key === "reverse" ? 2.1 : 2.8;
      ctx.lineJoin = "round";
      if ("shadowOffset" in entry) {
        ctx.save();
        ctx.translate(entry.shadowOffset, entry.shadowOffset);
        ctx.fillStyle = "#263143";
        ctx.fill(body);
        ctx.restore();
      }
      ctx.fill(body);
      ctx.stroke(body);
      if ("detail" in entry) {
        const detail = new Path2D(entry.detail);
        ctx.lineWidth = 2.6;
        ctx.lineCap = "round";
        ctx.stroke(detail);
      }
      if ("eyes" in entry && entry.eyes) {
        ctx.fillStyle = "#263143";
        ctx.beginPath();
        ctx.arc(15, 17, 2.5, 0, Math.PI * 2);
        ctx.arc(25, 17, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      if ("mark" in entry) {
        ctx.fillStyle = "#263143";
        ctx.font = "bold 15px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(entry.mark, 26, 32);
      }
    }
    ctx.restore();
  }

  private prebakeFoodSprites(): void {
    for (const [tierIndex, tier] of FOOD_TIERS.entries()) {
      for (let bucket = 0; bucket < FOOD_MARKER_COLORS.length; bucket += 1) {
        this.getCachedSketch(FOOD_SPRITE_KEYS[tier][bucket], FOOD_RADIUS[tier],
          FOOD_MARKER_FILLS[bucket], FOOD_PENCIL,
          stableSeed(tierIndex * FOOD_MARKER_COLORS.length + bucket, 12), "circle", "food");
      }
    }
  }

  private drawFood(tier: string, color: string, x: number, y: number,
    radius: number, hasAsset: boolean): void {
    const tierIndex = FOOD_TIERS.indexOf(tier as typeof FOOD_TIERS[number]);
    const spriteTier = tierIndex < 0 ? "small" : tier;
    const baseRadius = FOOD_RADIUS[spriteTier];
    const bucket = foodColorBucket(color || "#EEC95B");
    const key = hasAsset ? FOOD_OUTLINE_KEYS[spriteTier] : FOOD_SPRITE_KEYS[spriteTier][bucket];
    this.drawCachedSketch(key, x, y, baseRadius,
      hasAsset ? "" : FOOD_MARKER_FILLS[bucket], FOOD_PENCIL,
      stableSeed(Math.max(0, tierIndex) * FOOD_MARKER_COLORS.length + (hasAsset ? 0 : bucket), 12),
      "circle", radius / baseRadius, "food");
  }

  private drawCellSketch(cell: CellDTO, color: string, hasAsset: boolean,
    boilTick: number, renderCount: number): void {
    const radiusBucket = Math.max(CELL_RADIUS_BUCKET,
      Math.round(cell.effectiveRadius / CELL_RADIUS_BUCKET) * CELL_RADIUS_BUCKET);
    const phase = ((cell.id % CELL_SEED_VARIANTS) + CELL_SEED_VARIANTS) % CELL_SEED_VARIANTS;
    let state = this.cellBoilStates.get(cell.id);
    if (!state) {
      state = { x: cell.x, y: cell.y,
        variantIndex: (boilTick + phase) % CELL_SEED_VARIANTS, lastSeenRender: renderCount };
      this.cellBoilStates.set(cell.id, state);
    } else {
      const dx = cell.x - state.x;
      const dy = cell.y - state.y;
      if (dx * dx + dy * dy > CELL_MOTION_THRESHOLD * CELL_MOTION_THRESHOLD) {
        state.variantIndex = (boilTick + phase) % CELL_SEED_VARIANTS;
        state.x = cell.x;
        state.y = cell.y;
      }
      state.lastSeenRender = renderCount;
    }
    const fill = hasAsset ? "" : markerFill(inkColor(color), 0.78);
    const spriteColor = hasAsset ? `outline:${color}` : color;
    const key = `cell:${spriteColor}:${radiusBucket}:${state.variantIndex}`;
    this.drawCachedSketch(key, cell.x, cell.y, radiusBucket, fill, "#283143",
      stableSeed(radiusBucket, state.variantIndex + 11), "circle",
      cell.effectiveRadius / radiusBucket, "cell");
  }

  private drawPickup(pickup: PickupDTO, hasAsset: boolean): void {
    const { ctx } = this;
    ctx.save();
    const key = guideKeyForPickup(pickup.kind, pickup.variant);
    const bob = Math.sin(Date.now() / 560 + pickup.id * 1.37) * 1.4;
    ctx.translate(pickup.x, pickup.y + bob);
    this.drawCachedSketch(`stamp:pickup:${key}:${hasAsset}`, 0, 0, PICKUP_STAMP_RADIUS,
      hasAsset ? "" : "#FFF7E6", "#263143", stableSeed(key.length, 21), "circle",
      1, "other", key);
    ctx.restore();
  }

  private drawNpc(npc: NpcDTO, hasAsset: boolean, ownerColor?: string): void {
    const { ctx } = this;
    const now = Date.now();
    const state = npc.state ?? "active";
    let stateTime = this.npcStateTimes.get(npc.id);
    if (!stateTime || stateTime.state !== state) {
      stateTime = { state, at: now };
      this.npcStateTimes.set(npc.id, stateTime);
    }
    const stateAge = (now - stateTime.at) / 1000;
    let eventTime = this.npcEventTimes.get(npc.id);
    if (!eventTime || eventTime.atMs !== (npc.eventAtMs ?? 0)) {
      eventTime = { atMs: npc.eventAtMs ?? 0, at: now };
      this.npcEventTimes.set(npc.id, eventTime);
    }
    const eventAge = (now - eventTime.at) / 1000;
    const vx = npc.vx ?? 0;
    const vy = npc.vy ?? 0;
    const speed = Math.hypot(vx, vy);
    if (npc.kind === "chain_chomp" && npc.anchorX != null && npc.anchorY != null &&
        Number.isFinite(npc.anchorX) && Number.isFinite(npc.anchorY)) {
      ctx.save();
      ctx.strokeStyle = "#4B3C57";
      ctx.lineWidth = 3.2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(npc.anchorX!, npc.anchorY!);
      ctx.lineTo(npc.x, npc.y);
      ctx.stroke();
      ctx.setLineDash([]);
      const dx = npc.x - npc.anchorX!;
      const dy = npc.y - npc.anchorY!;
      const distance = Math.hypot(dx, dy);
      ctx.lineWidth = 1.8;
      for (let link = 1; link <= Math.min(8, Math.floor(distance / 12)); link += 1) {
        const t = 1 - link * 12 / distance;
        ctx.beginPath();
        ctx.ellipse(npc.anchorX! + dx * t, npc.anchorY! + dy * t +
          Math.sin(link * 2.4) * 2, 4.5, 3.2, link * 0.6, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = "#4B3C57";
      ctx.beginPath();
      ctx.arc(npc.anchorX!, npc.anchorY!, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.save();
    ctx.translate(npc.x, npc.y);
    const key = (npc.kind === "ghost" || npc.kind === "chain_chomp" ||
      npc.kind === "koopa_shell" || npc.kind === "pacman") ? npc.kind : "ghost";
    const alternate = key === "pacman" && Math.sin(now * (0.006 + speed * 0.000025) + npc.id) > 0;
    if (key === "ghost") {
      ctx.translate(0, Math.sin(now / 480 + npc.id) * 2.5);
      if (state === "returning") {
        ctx.fillStyle = "rgba(255, 199, 87, 0.23)";
        ctx.beginPath(); ctx.arc(0, 0, 31 + Math.sin(now / 170) * 3, 0, Math.PI * 2); ctx.fill();
        if ((npc.carriedMass ?? 0) > 0) {
          const tailX = speed ? -vx / speed * 33 : -32;
          const tailY = speed ? -vy / speed * 33 : 6;
          ctx.fillStyle = "#FFD476";
          ctx.beginPath(); ctx.arc(tailX, tailY, 5 + Math.sin(now / 190) * 1.5, 0, Math.PI * 2); ctx.fill();
        }
      }
      if (state === "fading") {
        ctx.globalAlpha *= Math.max(0, 1 - stateAge / 0.62);
        ctx.translate(0, -stateAge * 48);
      }
    }
    if (key === "pacman") {
      if (state === "returning") {
        ctx.fillStyle = "rgba(239, 114, 76, 0.2)";
        ctx.beginPath(); ctx.arc(0, 0, 30 + Math.sin(now / 150) * 3, 0, Math.PI * 2); ctx.fill();
      }
      if (state === "defeated") {
        if (stateAge < 0.18) ctx.scale(1 + stateAge * 0.65, 1 + stateAge * 0.65);
        else if (stateAge < 0.36) ctx.rotate((stateAge - 0.18) / 0.18 * Math.PI);
        else {
          const progress = Math.min(1, (stateAge - 0.36) / 0.3);
          ctx.rotate(Math.PI + progress * Math.PI * 1.4);
          ctx.scale(1 - progress, 1 - progress);
          ctx.globalAlpha *= 1 - progress;
        }
      } else if (state === "fading") {
        const progress = Math.min(1, stateAge / 0.6);
        ctx.scale(1 - progress, 1 - progress);
        ctx.globalAlpha *= 1 - progress;
      }
    }
    if (key === "chain_chomp") {
      ctx.translate(Math.sin(now / 36 + npc.id) * 1.2, Math.cos(now / 41 + npc.id) * 1.2);
      if (state === "telegraph") {
        const pulse = 1 + Math.sin(now / 48) * 0.12;
        ctx.scale(pulse, pulse);
        ctx.strokeStyle = Math.floor(now / 75) % 2 ? "#C9272E" : "#DC9C35";
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, 0, 30, 0, Math.PI * 2); ctx.stroke();
      }
      if (state === "exploded") {
        const progress = Math.min(1, stateAge / 0.5);
        ctx.save();
        ctx.globalAlpha *= 1 - progress;
        ctx.strokeStyle = "#A53E32";
        ctx.lineWidth = 4 - progress * 2;
        ctx.beginPath(); ctx.arc(0, 0, 320 * progress, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
        ctx.scale(1 + progress * 1.7, 1 + progress * 1.7);
        ctx.globalAlpha *= 1 - progress;
      }
    }
    if (key === "koopa_shell") {
      let spin = this.shellSpin.get(npc.id);
      if (!spin) {
        spin = { angle: npc.id, at: now };
        this.shellSpin.set(npc.id, spin);
      }
      const spinDt = Math.min(0.1, Math.max(0, (now - spin.at) / 1000));
      spin.at = now;
      if (speed > 1) spin.angle += spinDt * Math.max(3, speed / 34);
      const impact = npc.event === "impact" && eventAge < 0.22 ? 1 - eventAge / 0.22 : 0;
      if (impact > 0) {
        ctx.fillStyle = `rgba(255, 206, 113, ${impact * 0.35})`;
        ctx.beginPath(); ctx.arc(0, 0, 30, 0, Math.PI * 2); ctx.fill();
        ctx.scale(1 + impact * 0.22, 1 - impact * 0.17);
      }
      if (speed > 1) {
        ctx.save();
        ctx.rotate(Math.atan2(vy, vx));
        ctx.strokeStyle = "#4B6669";
        ctx.lineWidth = 1.5;
        for (let line = -1; line <= 1; line += 1) {
          const trail = 9 + Math.sin(spin.angle * 2 + line) * 2;
          ctx.beginPath(); ctx.moveTo(-29 - line * 3, line * 8);
          ctx.lineTo(-29 - line * 3 - trail, line * 8 - 2); ctx.stroke();
        }
        ctx.restore();
      }
      ctx.rotate(spin.angle);
    }
    if (key === "pacman") {
      if (speed > 1) this.npcHeadings.set(npc.id, Math.atan2(vy, vx));
      ctx.save();
      ctx.rotate(this.npcHeadings.get(npc.id) ?? 0);
    }
    const stampColor = key === "ghost" || key === "pacman" ? ownerColor : undefined;
    this.drawCachedSketch(`stamp:npc:${key}:${hasAsset}:${alternate}:${stampColor ?? ""}`,
      0, 0, NPC_STAMP_RADIUS,
      hasAsset ? "" : "#FFF7E6", "#263143", stableSeed(key.length, 31), "circle",
      1, "other", key, alternate, stampColor);
    if (key === "pacman") {
      if (state === "defeated" && stateAge < 0.18) {
        ctx.fillStyle = PAPER;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(24, -16);
        ctx.lineTo(24, 16); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
      if ((npc.carriedMass ?? 0) > 0 && state !== "defeated") {
        ctx.fillStyle = "#A84830";
        ctx.font = "bold 10px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(`+${Math.round(npc.carriedMass ?? 0)}`, 0, 28);
      }
    }
    if (key === "ghost") {
      const eyeX = Math.max(-2.5, Math.min(2.5, vx / 80));
      const eyeY = Math.max(-2, Math.min(2, vy / 80));
      ctx.fillStyle = "#273044";
      ctx.beginPath(); ctx.arc(-7 + eyeX, -3 + eyeY, 2.3, 0, Math.PI * 2);
      ctx.arc(7 + eyeX, -3 + eyeY, 2.3, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#B77B55"; ctx.lineWidth = 1.3;
      ctx.beginPath();
      for (let index = 0; index < 4; index += 1) {
        const x = -17 + index * 11;
        ctx.moveTo(x, 15);
        ctx.quadraticCurveTo(x + Math.sin(now / 200 + index) * 3, 22,
          x + 2, 19 + Math.sin(now / 240 + index) * 3);
      }
      ctx.stroke();
    }
    if (key === "koopa_shell") {
      ctx.strokeStyle = "#263143";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-30, -7); ctx.lineTo(-26, -9);
      ctx.moveTo(26, 7); ctx.lineTo(30, 9);
      ctx.stroke();
    }
    ctx.restore();
  }

  private polygonPoints(radius: number, sides: number, rotation = 0): [number, number][] {
    return Array.from({ length: sides }, (_, index) => {
      const angle = rotation + index * Math.PI * 2 / sides;
      return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    });
  }

  private drawPlayer(player: PlayerDTO, boilTick: number, renderCount: number, worldTimeMs: number): void {
    const { ctx } = this;
    const landingAge = worldTimeMs - (player.starLandedAtMs ?? -1_000);
    if (!player.starFlying && landingAge >= 0 && landingAge < 650 && player.cells.length) {
      const total = player.cells.reduce((mass, cell) => mass + cell.mass, 0);
      const x = player.cells.reduce((sum, cell) => sum + cell.x * cell.mass, 0) / total;
      const y = player.cells.reduce((sum, cell) => sum + cell.y * cell.mass, 0) / total;
      const progress = landingAge / 650;
      ctx.save();
      ctx.globalAlpha = (1 - progress) * 0.9;
      ctx.strokeStyle = "#D07A19";
      ctx.lineWidth = 5 * (1 - progress) + 1;
      ctx.beginPath(); ctx.arc(x, y, 25 + progress * 280, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "#F4C05E";
      ctx.lineWidth = 3;
      for (let index = 0; index < 12; index += 1) {
        const angle = index * Math.PI / 6;
        const inner = 28 + progress * 205;
        const outer = inner + 30 * (1 - progress);
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(angle) * inner, y + Math.sin(angle) * inner);
        ctx.lineTo(x + Math.cos(angle) * outer, y + Math.sin(angle) * outer);
        ctx.stroke();
      }
      ctx.restore();
    }
    if (player.activeEffects?.vortex && player.cells.length) {
      const total = player.cells.reduce((mass, cell) => mass + cell.mass, 0);
      const x = player.cells.reduce((sum, cell) => sum + cell.x * cell.mass, 0) / total;
      const y = player.cells.reduce((sum, cell) => sum + cell.y * cell.mass, 0) / total;
      const pulse = Math.sin(Date.now() / 130);
      ctx.save();
      ctx.strokeStyle = "#8762A8";
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 3;
      ctx.setLineDash([9, 8]);
      ctx.beginPath(); ctx.arc(x, y, 135 + pulse * 8, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      for (let index = 0; index < 8; index += 1) {
        const angle = index * Math.PI / 4 + Date.now() / 1100;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(angle) * 188, y + Math.sin(angle) * 188);
        ctx.lineTo(x + Math.cos(angle) * 151, y + Math.sin(angle) * 151);
        ctx.stroke();
      }
      ctx.restore();
    }
    for (const cell of player.cells) {
      const radius = cell.effectiveRadius;
      if (!this.isVisible(cell.x, cell.y, radius)) continue;
      ctx.save();
      if (player.activeEffects?.skip) ctx.globalAlpha *= 0.38;
      const cellAlpha = ctx.globalAlpha;
      if (player.starFlying) {
        const speed = Math.hypot(cell.vx, cell.vy);
        const dx = speed > 1 ? cell.vx / speed : 1;
        const dy = speed > 1 ? cell.vy / speed : 0;
        ctx.strokeStyle = "#D09A25";
        ctx.lineWidth = 3;
        ctx.globalAlpha *= 0.7;
        for (let index = 0; index < 3; index += 1) {
          const offset = radius + 15 + index * 17;
          ctx.beginPath();
          ctx.moveTo(cell.x - dx * offset - dy * (index - 1) * 9,
            cell.y - dy * offset + dx * (index - 1) * 9);
          ctx.lineTo(cell.x - dx * (offset + 12) - dy * (index - 1) * 9,
            cell.y - dy * (offset + 12) + dx * (index - 1) * 9);
          ctx.stroke();
        }
        ctx.beginPath();
        const starX = cell.x - dx * (radius + 5);
        const starY = cell.y - dy * (radius + 5);
        for (let point = 0; point < 10; point += 1) {
          const angle = -Math.PI / 2 + point * Math.PI / 5;
          const starRadius = point % 2 ? 9 : 18;
          const x = starX + Math.cos(angle) * starRadius;
          const y = starY + Math.sin(angle) * starRadius;
          if (point === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fillStyle = "#F4C05E";
        ctx.fill();
        ctx.stroke();
        ctx.globalAlpha = cellAlpha;
      }
      const hasAsset = this.drawAsset("cell", cell.x, cell.y, radius);
      this.drawCellSketch(cell, player.color, hasAsset, boilTick, renderCount);
      if (player.starFlying) {
        ctx.strokeStyle = "#F5C24F";
        ctx.lineWidth = 3 + Math.sin(Date.now() / 100) * 1.2;
        ctx.beginPath(); ctx.arc(cell.x, cell.y, radius + 5, 0, Math.PI * 2); ctx.stroke();
      } else if (worldTimeMs - (player.starLandedAtMs ?? -1_000) < 420 &&
        worldTimeMs - (player.starLandedAtMs ?? -1_000) >= 0) {
        const progress = (worldTimeMs - player.starLandedAtMs) / 420;
        ctx.globalAlpha *= 1 - progress;
        ctx.strokeStyle = "#D09A25";
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(cell.x, cell.y, radius + progress * 35, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = cellAlpha;
      }
      ctx.fillStyle = "#182638";
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 4;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `bold ${Math.max(12, Math.min(24, radius * 0.55))}px sans-serif`;
      const label = player.name.slice(0, 32);
      ctx.strokeText(label, cell.x, cell.y);
      ctx.fillText(label, cell.x, cell.y);
      ctx.restore();
    }
  }

  private drawAsset(kind: AssetKind, x: number, y: number, radius: number): boolean {
    const image = this.useCustomAssets ? this.assets[kind] : undefined;
    if (!image?.complete || image.naturalWidth === 0) return false;
    this.ctx.save();
    this.ctx.globalAlpha = kind === "cell" || kind === "npc" ? 0.8 : 0.85;
    this.ctx.drawImage(image, x - radius, y - radius, radius * 2, radius * 2);
    this.ctx.restore();
    return true;
  }

  private ring(x: number, y: number, radius: number, color: string, width: number): void {
    this.ctx.beginPath();
    this.ctx.arc(x, y, radius, 0, Math.PI * 2);
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = width;
    this.ctx.stroke();
  }
}
