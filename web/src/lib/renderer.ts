import type { Camera } from "./camera";
import type { GameSnapshot, NpcDTO, PickupDTO, PlayerDTO } from "./types";

type AssetKind = "food" | "cell" | "pickup" | "npc";
const ASSET_KINDS: AssetKind[] = ["food", "cell", "pickup", "npc"];
const GRID_SIZE = 100;
const MASS_RADIUS = 2.2;

const lerp = (from: number, to: number, alpha: number) => from + (to - from) * alpha;

/** Blend positions by stable entity ID without delaying births, deaths, or match transitions. */
export function interpolateSnapshot(previous: GameSnapshot | null, current: GameSnapshot, alpha: number): GameSnapshot {
  if (!previous || previous.phase !== current.phase || !Number.isFinite(alpha) || alpha >= 1) return current;
  const blend = Math.max(0, alpha);
  const oldPlayers = new Map(previous.players.map((player) => [player.sessionId, player]));
  const oldNpcs = new Map(previous.npcs.map((npc) => [npc.id, npc]));
  return {
    ...current,
    players: current.players.map((player) => {
      const oldPlayer = oldPlayers.get(player.sessionId);
      if (!oldPlayer) return player;
      const oldCells = new Map(oldPlayer.cells.map((cell) => [cell.id, cell]));
      return {
        ...player,
        cells: player.cells.map((cell) => {
          const oldCell = oldCells.get(cell.id);
          return oldCell ? {
            ...cell,
            x: lerp(oldCell.x, cell.x, blend),
            y: lerp(oldCell.y, cell.y, blend),
            mass: lerp(oldCell.mass, cell.mass, blend),
          } : cell;
        }),
      };
    }),
    npcs: current.npcs.map((npc) => {
      const oldNpc = oldNpcs.get(npc.id);
      if (!oldNpc || oldNpc.kind !== npc.kind) return npc;
      return {
        ...npc,
        x: lerp(oldNpc.x, npc.x, blend),
        y: lerp(oldNpc.y, npc.y, blend),
        anchorX: oldNpc.anchorX !== null && npc.anchorX !== null
          ? lerp(oldNpc.anchorX, npc.anchorX, blend) : npc.anchorX,
        anchorY: oldNpc.anchorY !== null && npc.anchorY !== null
          ? lerp(oldNpc.anchorY, npc.anchorY, blend) : npc.anchorY,
      };
    }),
  };
}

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
        this.drawPickup(pickup, radius);
      }
    }

    for (const npc of snapshot.npcs) {
      const radius = 18;
      if (!this.drawAsset("npc", npc.x, npc.y, radius)) {
        this.drawNpc(npc, radius);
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

  private drawPickup(pickup: PickupDTO, radius: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(pickup.x, pickup.y);
    ctx.fillStyle = pickup.kind === "event" ? "#e9ad47" : "#7950ad";
    ctx.strokeStyle = "#fff2d1";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -radius);
    ctx.lineTo(radius, 0);
    ctx.lineTo(0, radius);
    ctx.lineTo(-radius, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = "#fff8de";
    ctx.fillStyle = "#fff8de";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    switch (pickup.variant) {
      case "ember_stride":
        ctx.moveTo(-6, -7); ctx.lineTo(1, -7); ctx.lineTo(-3, 0);
        ctx.lineTo(6, 0); ctx.lineTo(-3, 8); ctx.lineTo(-1, 2); ctx.lineTo(-7, 2);
        ctx.closePath(); ctx.fill(); break;
      case "harvest_pull":
        ctx.arc(0, 0, 7, Math.PI * 0.15, Math.PI * 0.85, true);
        ctx.stroke();
        ctx.fillRect(-8, 2, 4, 4); ctx.fillRect(4, 2, 4, 4); break;
      case "mirror_twist":
        ctx.moveTo(-7, -4); ctx.lineTo(6, -4); ctx.lineTo(3, -7);
        ctx.moveTo(6, 4); ctx.lineTo(-7, 4); ctx.lineTo(-4, 7);
        ctx.stroke(); break;
      case "spring_skip":
        ctx.moveTo(-7, 6); ctx.lineTo(-2, 0); ctx.lineTo(2, 4);
        ctx.lineTo(7, -6); ctx.stroke(); break;
      case "dawn_totem":
        ctx.moveTo(0, -8); ctx.lineTo(7, -3); ctx.lineTo(5, 5);
        ctx.lineTo(0, 8); ctx.lineTo(-5, 5); ctx.lineTo(-7, -3);
        ctx.closePath(); ctx.stroke(); break;
      default:
        ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  private drawNpc(npc: NpcDTO, radius: number): void {
    const { ctx } = this;
    ctx.save();
    if (npc.kind === "chained_orb" && npc.anchorX !== null && npc.anchorY !== null) {
      ctx.strokeStyle = "#b9a6db";
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(npc.anchorX, npc.anchorY); ctx.lineTo(npc.x, npc.y); ctx.stroke();
      this.circle(npc.anchorX, npc.anchorY, 6, "#b9a6db");
    }
    ctx.translate(npc.x, npc.y);
    ctx.lineWidth = 2.5;
    switch (npc.kind) {
      case "lantern_ghost":
        ctx.fillStyle = "#f6bd60";
        ctx.beginPath();
        ctx.moveTo(0, -radius); ctx.bezierCurveTo(radius, -radius, radius, radius * 0.5, radius * 0.6, radius);
        ctx.lineTo(0, radius * 0.6); ctx.lineTo(-radius * 0.6, radius);
        ctx.bezierCurveTo(-radius, radius * 0.5, -radius, -radius, 0, -radius);
        ctx.fill();
        ctx.fillStyle = "#542847";
        ctx.beginPath(); ctx.arc(-5, -2, 2.5, 0, Math.PI * 2); ctx.arc(5, -2, 2.5, 0, Math.PI * 2); ctx.fill();
        break;
      case "spinning_shell":
        ctx.fillStyle = "#3a9b84"; ctx.strokeStyle = "#c6f0c8";
        this.polygon(0, 0, radius, 6); ctx.fill(); ctx.stroke();
        this.polygon(0, 0, radius * 0.57, 6); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-radius, 0); ctx.lineTo(radius, 0); ctx.stroke();
        break;
      case "chomper":
        ctx.fillStyle = "#e47761";
        ctx.beginPath(); ctx.arc(0, 0, radius, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "#4d1b25";
        ctx.beginPath(); ctx.moveTo(-radius * 0.7, -3); ctx.lineTo(radius * 0.7, -3);
        ctx.moveTo(-radius * 0.6, 4); ctx.lineTo(radius * 0.6, 4); ctx.stroke();
        ctx.fillStyle = "#fff3d6"; ctx.fillRect(-5, -radius * 0.65, 4, 4); ctx.fillRect(3, -radius * 0.65, 4, 4);
        break;
      case "chained_orb":
        ctx.strokeStyle = "#b9a6db";
        ctx.beginPath(); ctx.arc(0, 0, radius + 4, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = "#7952a4";
        this.polygon(0, 0, radius, 8, Math.PI / 8); ctx.fill();
        ctx.fillStyle = "#ebd8ff"; ctx.beginPath(); ctx.arc(-4, -4, 4, 0, Math.PI * 2); ctx.fill();
        break;
      default:
        this.circle(0, 0, radius, "#ef8354");
        this.ring(0, 0, radius, "#ffe5cc", 2);
    }
    ctx.restore();
  }

  private polygon(x: number, y: number, radius: number, sides: number, rotation = 0): void {
    this.ctx.beginPath();
    for (let i = 0; i < sides; i += 1) {
      const angle = rotation + i * Math.PI * 2 / sides;
      const px = x + Math.cos(angle) * radius;
      const py = y + Math.sin(angle) * radius;
      if (i === 0) this.ctx.moveTo(px, py);
      else this.ctx.lineTo(px, py);
    }
    this.ctx.closePath();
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
      if (player.activeEffect) {
        const effectColor = player.activeEffect === "shield" ? "#67e8f9"
          : player.activeEffect === "stunned" ? "#fb7185"
          : player.activeEffect === "reversed" ? "#c4b5fd" : "#fbbf24";
        this.ring(cell.x, cell.y, radius + 9, effectColor, 2);
      }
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
