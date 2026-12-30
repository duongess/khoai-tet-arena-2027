import type { CellDTO, GameSnapshot, PlayerDTO } from "./types";

/** Small local visual effects. Coordinates use the caller's current canvas space. */
export class Particle {
  age = 0;
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  radius: number;
  lifetime: number;

  constructor(
    x: number, y: number, vx: number, vy: number, color: string,
    radius = 3, lifetime = 0.5,
  ) {
    this.x = x; this.y = y; this.vx = vx; this.vy = vy;
    this.color = color; this.radius = radius; this.lifetime = lifetime;
  }

  get alive(): boolean { return this.age < this.lifetime; }

  update(dt: number): void {
    this.age += dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
  }

  draw(ctx: CanvasRenderingContext2D): void {
    if (!this.alive) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - this.age / this.lifetime);
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

export class FloatingText {
  age = 0;
  x: number;
  y: number;
  text: string;
  color: string;
  lifetime: number;
  riseSpeed: number;

  constructor(
    x: number, y: number, text: string, color = "#ffffff",
    lifetime = 0.8, riseSpeed = 35,
  ) {
    this.x = x; this.y = y; this.text = text;
    this.color = color; this.lifetime = lifetime; this.riseSpeed = riseSpeed;
  }

  get alive(): boolean { return this.age < this.lifetime; }

  update(dt: number): void {
    this.age += dt;
    this.y -= this.riseSpeed * dt;
  }

  draw(ctx: CanvasRenderingContext2D): void {
    if (!this.alive) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - this.age / this.lifetime);
    ctx.fillStyle = this.color;
    ctx.font = "bold 16px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(this.text, this.x, this.y);
    ctx.restore();
  }
}

export interface Absorption {
  cell: CellDTO;
  color: string;
  targetOwnerId: string;
  targetCellId: number;
}

const MAX_ABSORPTIONS = 24;
const MAX_PARTICLES = 160;
const MAX_FLOATING_TEXTS = 32;
const MAX_NPC_BURSTS = 24;

class NpcBurst {
  age = 0;
  readonly lifetime: number;
  readonly kind: "smoke" | "shrapnel" | "spark";
  readonly x: number;
  readonly y: number;
  readonly seed: number;
  constructor(kind: "smoke" | "shrapnel" | "spark", x: number, y: number, seed: number) {
    this.kind = kind; this.x = x; this.y = y; this.seed = seed;
    this.lifetime = kind === "smoke" ? 0.7 : kind === "shrapnel" ? 0.48 : 0.3;
  }
  get alive(): boolean { return this.age < this.lifetime; }
  update(dt: number): void { this.age += dt; }
  draw(ctx: CanvasRenderingContext2D): void {
    const progress = Math.min(1, this.age / this.lifetime);
    const count = this.kind === "shrapnel" ? 18 : this.kind === "smoke" ? 5 : 6;
    ctx.save();
    ctx.globalAlpha = (1 - progress) * 0.8;
    ctx.strokeStyle = this.kind === "smoke" ? "#6B6874" : this.kind === "spark" ? "#D77632" : "#A53E32";
    ctx.lineWidth = this.kind === "shrapnel" ? 2.5 : 1.8;
    for (let index = 0; index < count; index += 1) {
      const angle = index * Math.PI * 2 / count + this.seed;
      const radius = (this.kind === "shrapnel" ? 15 : 8) + progress *
        (this.kind === "shrapnel" ? 320 : 28);
      const x = this.x + Math.cos(angle) * radius;
      const y = this.y + Math.sin(angle) * radius - (this.kind === "smoke" ? progress * 28 : 0);
      ctx.beginPath();
      if (this.kind === "smoke") ctx.arc(x, y, 3 + progress * 7, angle, angle + Math.PI * 1.3);
      else {
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(angle) * (8 + progress * 9),
          y + Math.sin(angle) * (8 + progress * 9));
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

function totalMass(player: PlayerDTO): number {
  let mass = 0;
  for (const cell of player.cells) mass += cell.mass;
  return mass;
}

/** Infer PvP eats from consecutive authoritative snapshots; no event packet is needed. */
export function detectAbsorptions(previous: GameSnapshot | null, current: GameSnapshot): Absorption[] {
  if (!previous || previous.phase !== "playing" || current.phase !== "playing" ||
      current.worldTimeMs <= previous.worldTimeMs) return [];
  const oldPlayers = new Map<string, PlayerDTO>();
  for (const player of previous.players) oldPlayers.set(player.sessionId, player);
  const liveCells = new Set<number>();
  for (const player of current.players) for (const cell of player.cells) liveCells.add(cell.id);
  const gains = current.players.map((player) => ({
    player, gain: totalMass(player) - totalMass(oldPlayers.get(player.sessionId) ?? player),
  }));
  const result: Absorption[] = [];
  for (const victim of previous.players) {
    for (const cell of victim.cells) {
      if (liveCells.has(cell.id)) continue;
      let nearestPlayer: PlayerDTO | null = null;
      let nearestCell: CellDTO | null = null;
      let nearestDistance = Infinity;
      for (const { player, gain } of gains) {
        if (player.sessionId === victim.sessionId || gain < cell.mass - 0.5) continue;
        for (const target of player.cells) {
          const dx = target.x - cell.x;
          const dy = target.y - cell.y;
          const distance = dx * dx + dy * dy;
          const reach = target.effectiveRadius + cell.effectiveRadius + 60;
          if (distance >= reach * reach || distance >= nearestDistance) continue;
          nearestDistance = distance;
          nearestPlayer = player;
          nearestCell = target;
        }
      }
      if (!nearestPlayer || !nearestCell) continue;
      result.push({ cell, color: victim.color,
        targetOwnerId: nearestPlayer.sessionId, targetCellId: nearestCell.id });
      if (result.length >= MAX_ABSORPTIONS) return result;
    }
  }
  return result;
}

/** A vanished cell shrinks and follows the winning cell for a brief local-only beat. */
export class AbsorbEffect {
  age = 0;
  readonly lifetime = 0.28;
  private readonly absorption: Absorption;
  private x: number;
  private y: number;
  private targetX: number;
  private targetY: number;

  constructor(absorption: Absorption) {
    this.absorption = absorption;
    this.x = absorption.cell.x;
    this.y = absorption.cell.y;
    this.targetX = this.x;
    this.targetY = this.y;
  }

  get alive(): boolean { return this.age < this.lifetime; }

  update(dt: number, snapshot: GameSnapshot): void {
    this.age += dt;
    const target = snapshot.players.find((player) => player.sessionId === this.absorption.targetOwnerId)
      ?.cells.find((cell) => cell.id === this.absorption.targetCellId);
    if (target) {
      this.targetX = target.x;
      this.targetY = target.y;
    }
    const pull = 1 - Math.exp(-18 * dt);
    this.x += (this.targetX - this.x) * pull;
    this.y += (this.targetY - this.y) * pull;
  }

  draw(ctx: CanvasRenderingContext2D): void {
    if (!this.alive) return;
    const progress = Math.min(1, this.age / this.lifetime);
    const radius = this.absorption.cell.effectiveRadius * (1 - progress) ** 1.6;
    ctx.save();
    ctx.globalAlpha = (1 - progress) * 0.75;
    ctx.fillStyle = this.absorption.color;
    ctx.strokeStyle = "#283143";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(this.x, this.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

export class EffectsManager {
  private particles: Particle[] = [];
  private texts: FloatingText[] = [];
  private absorptions: AbsorbEffect[] = [];
  private npcBursts: NpcBurst[] = [];
  private shakeAge = 1;

  addNpcEvents(previous: GameSnapshot | null, current: GameSnapshot): void {
    if (!previous || current.phase !== "playing" || previous.phase !== "playing") return;
    const old = new Map(previous.npcs.map((npc) => [npc.id, npc.eventAtMs ?? 0]));
    for (const npc of current.npcs) {
      if (!npc.event || !npc.eventAtMs || npc.eventAtMs <= (old.get(npc.id) ?? 0)) continue;
      const kind = npc.event === "exploded" ? "shrapnel" :
        npc.event === "impact" ? "spark" :
        npc.kind === "ghost" && (npc.event === "returned" || npc.event === "faded") ? "smoke" : null;
      if (!kind) continue;
      if (this.npcBursts.length >= MAX_NPC_BURSTS) this.npcBursts.shift();
      this.npcBursts.push(new NpcBurst(kind, npc.eventX ?? npc.x, npc.eventY ?? npc.y, npc.id));
      if (kind === "shrapnel") this.shakeAge = 0;
    }
  }

  applyCameraShake(ctx: CanvasRenderingContext2D, zoom: number): void {
    if (this.shakeAge >= 0.28) return;
    const amplitude = 8 * (1 - this.shakeAge / 0.28) / Math.max(zoom, 0.01);
    ctx.translate(Math.sin(this.shakeAge * 120) * amplitude,
      Math.cos(this.shakeAge * 93) * amplitude * 0.7);
  }

  addAbsorptions(events: Absorption[]): void {
    for (const event of events) {
      if (this.absorptions.length >= MAX_ABSORPTIONS) {
        this.absorptions.copyWithin(0, 1);
        this.absorptions.length = MAX_ABSORPTIONS - 1;
      }
      this.absorptions.push(new AbsorbEffect(event));
    }
  }

  addParticle(particle: Particle): void {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.copyWithin(0, 1);
      this.particles.length = MAX_PARTICLES - 1;
    }
    this.particles.push(particle);
  }

  addFloatingText(text: FloatingText): void {
    if (this.texts.length >= MAX_FLOATING_TEXTS) {
      this.texts.copyWithin(0, 1);
      this.texts.length = MAX_FLOATING_TEXTS - 1;
    }
    this.texts.push(text);
  }

  update(dt: number, snapshot?: GameSnapshot): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.shakeAge += dt;
    let burstCount = 0;
    for (const burst of this.npcBursts) {
      burst.update(dt);
      if (burst.alive) this.npcBursts[burstCount++] = burst;
    }
    this.npcBursts.length = burstCount;
    let kept = 0;
    for (const particle of this.particles) {
      particle.update(dt);
      if (particle.alive) this.particles[kept++] = particle;
    }
    this.particles.length = kept;
    kept = 0;
    for (const text of this.texts) {
      text.update(dt);
      if (text.alive) this.texts[kept++] = text;
    }
    this.texts.length = kept;
    kept = 0;
    for (const absorption of this.absorptions) {
      if (snapshot) absorption.update(dt, snapshot);
      if (absorption.alive) this.absorptions[kept++] = absorption;
    }
    this.absorptions.length = kept;
  }

  draw(ctx: CanvasRenderingContext2D): void {
    for (const burst of this.npcBursts) burst.draw(ctx);
    for (const particle of this.particles) particle.draw(ctx);
    for (const text of this.texts) text.draw(ctx);
    for (const absorption of this.absorptions) absorption.draw(ctx);
  }

  clear(): void {
    this.npcBursts.length = 0;
    this.shakeAge = 1;
    this.particles.length = 0;
    this.texts.length = 0;
    this.absorptions.length = 0;
  }
}
