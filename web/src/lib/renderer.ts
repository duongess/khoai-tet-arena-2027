import { Camera } from "./camera";
import type { GameSnapshot, PlayerDTO } from "./types";

type AssetKind = "food" | "cell" | "pickup" | "npc";
const ASSET_KINDS: AssetKind[] = ["food", "cell", "pickup", "npc"];
const GRID_SIZE = 100;
const MASS_RADIUS = 2.2;

export interface RendererOptions {
  useCustomAssets?: boolean;
}

/** Stateless world drawing apart from optional, local-only image caching. */
export class ArenaRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private useCustomAssets = false;
  private readonly assets: Partial<Record<AssetKind, HTMLImageElement>> = {};

  constructor(private readonly canvas: HTMLCanvasElement, options: RendererOptions = {}) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context is unavailable");
    this.ctx = ctx;
    this.setCustomAssetsEnabled(options.useCustomAssets ?? false);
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

  render(snapshot: GameSnapshot, camera: Camera, mapW: number, mapH: number): void {
    const { ctx, canvas } = this;
    const width = canvas.width;
    const height = canvas.height;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#2a0b14";
    ctx.fillRect(0, 0, width, height);
    camera.applyTransform(ctx, width, height);
    this.drawGrid(mapW, mapH);

    for (const food of snapshot.foods) {
      const radius = Math.sqrt(Math.max(0, food.mass)) * MASS_RADIUS;
      if (!this.drawAsset("food", food.x, food.y, radius)) {
        this.circle(food.x, food.y, radius, food.color || "#f6c453");
      }
      if (food.fromEject) this.ring(food.x, food.y, radius + 2, "#fff1c2", 1.5);
    }

    for (const pickup of snapshot.pickups) {
      const radius = Math.max(9, Math.sqrt(Math.max(0, pickup.mass)) * MASS_RADIUS);
      if (!this.drawAsset("pickup", pickup.x, pickup.y, radius)) {
        ctx.fillStyle = pickup.kind === "event" ? "#fbbf24" : "#a78bfa";
        ctx.beginPath();
        ctx.moveTo(pickup.x, pickup.y - radius);
        ctx.lineTo(pickup.x + radius, pickup.y);
        ctx.lineTo(pickup.x, pickup.y + radius);
        ctx.lineTo(pickup.x - radius, pickup.y);
        ctx.closePath();
        ctx.fill();
      }
    }

    for (const npc of snapshot.npcs) {
      const radius = 15;
      if (!this.drawAsset("npc", npc.x, npc.y, radius)) {
        this.circle(npc.x, npc.y, radius, "#ef8354");
        this.ring(npc.x, npc.y, radius, "#ffe5cc", 2);
      }
    }

    for (const player of snapshot.players) this.drawPlayer(player);
    if (snapshot.airdrop) {
      this.ring(snapshot.airdrop.x, snapshot.airdrop.y, 28, "#fbbf24", 3);
    }
    ctx.restore();
  }

  private drawGrid(mapW: number, mapH: number): void {
    const { ctx } = this;
    ctx.strokeStyle = "rgba(245, 199, 104, 0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= mapW; x += GRID_SIZE) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, mapH);
    }
    for (let y = 0; y <= mapH; y += GRID_SIZE) {
      ctx.moveTo(0, y);
      ctx.lineTo(mapW, y);
    }
    ctx.stroke();
    ctx.strokeStyle = "#e9b44c";
    ctx.lineWidth = 8;
    ctx.strokeRect(0, 0, mapW, mapH);
  }

  private drawPlayer(player: PlayerDTO): void {
    const { ctx } = this;
    for (const cell of player.cells) {
      const radius = Math.sqrt(Math.max(0, cell.mass)) * MASS_RADIUS;
      if (!this.drawAsset("cell", cell.x, cell.y, radius)) {
        this.circle(cell.x, cell.y, radius, player.color);
      }
      // The wire format has no health value. This ring shows mass relative to the player's peak.
      const massShare = player.maxMass > 0 ? Math.min(1, cell.mass / player.maxMass) : 1;
      ctx.beginPath();
      ctx.arc(cell.x, cell.y, radius + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * massShare);
      ctx.strokeStyle = player.isConnected ? "#fff2c7" : "#9ca3af";
      ctx.lineWidth = 3;
      ctx.stroke();
      if (player.activeEffect) this.ring(cell.x, cell.y, radius + 9, "#fbbf24", 2);
      if (player.heldItem) this.ring(cell.x, cell.y, radius + 13, "#a78bfa", 1.5);

      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#2a0b14";
      ctx.lineWidth = 3;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `bold ${Math.max(12, Math.min(24, radius * 0.55))}px sans-serif`;
      const label = player.name.slice(0, 32);
      ctx.strokeText(label, cell.x, cell.y);
      ctx.fillText(label, cell.x, cell.y);
    }
  }

  private drawAsset(kind: AssetKind, x: number, y: number, radius: number): boolean {
    const image = this.useCustomAssets ? this.assets[kind] : undefined;
    if (!image?.complete || image.naturalWidth === 0) return false;
    this.ctx.drawImage(image, x - radius, y - radius, radius * 2, radius * 2);
    return true;
  }

  private circle(x: number, y: number, radius: number, color: string): void {
    this.ctx.beginPath();
    this.ctx.arc(x, y, radius, 0, Math.PI * 2);
    this.ctx.fillStyle = color;
    this.ctx.fill();
  }

  private ring(x: number, y: number, radius: number, color: string, width: number): void {
    this.ctx.beginPath();
    this.ctx.arc(x, y, radius, 0, Math.PI * 2);
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = width;
    this.ctx.stroke();
  }
}
