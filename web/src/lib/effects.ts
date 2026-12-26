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

const totalMass = (player: PlayerDTO) => player.cells.reduce((sum, cell) => sum + cell.mass, 0);

/** Infer PvP eats from consecutive authoritative snapshots; no event packet is needed. */
export function detectAbsorptions(previous: GameSnapshot | null, current: GameSnapshot): Absorption[] {
  if (!previous || previous.phase !== "playing" || current.phase !== "playing" ||
      current.worldTimeMs <= previous.worldTimeMs) return [];
  const oldPlayers = new Map(previous.players.map((player) => [player.sessionId, player]));
  const liveCells = new Set(current.players.flatMap((player) => player.cells.map((cell) => cell.id)));
  const gains = current.players.map((player) => ({
    player, gain: totalMass(player) - totalMass(oldPlayers.get(player.sessionId) ?? player),
  }));
  const result: Absorption[] = [];
  for (const victim of previous.players) {
    for (const cell of victim.cells) {
      if (liveCells.has(cell.id)) continue;
      const candidate = gains.filter(({ player, gain }) =>
        player.sessionId !== victim.sessionId && gain >= cell.mass - 0.5)
        .flatMap(({ player }) => player.cells.map((target) => ({ player, target })))
        .filter(({ target }) => Math.hypot(target.x - cell.x, target.y - cell.y) <
          target.effectiveRadius + cell.effectiveRadius + 60)
        .sort((a, b) => Math.hypot(a.target.x - cell.x, a.target.y - cell.y) -
          Math.hypot(b.target.x - cell.x, b.target.y - cell.y))[0];
      if (!candidate) continue;
      result.push({ cell, color: victim.color,
        targetOwnerId: candidate.player.sessionId, targetCellId: candidate.target.id });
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

  addAbsorptions(events: Absorption[]): void {
    for (const event of events) {
      if (this.absorptions.length >= 32) this.absorptions.shift();
      this.absorptions.push(new AbsorbEffect(event));
    }
  }

  addParticle(particle: Particle): void {
    if (this.particles.length >= 300) this.particles.shift();
    this.particles.push(particle);
  }

  addFloatingText(text: FloatingText): void {
    if (this.texts.length >= 50) this.texts.shift();
    this.texts.push(text);
  }

  update(dt: number, snapshot?: GameSnapshot): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    for (const particle of this.particles) particle.update(dt);
    for (const text of this.texts) text.update(dt);
    if (snapshot) for (const absorption of this.absorptions) absorption.update(dt, snapshot);
    this.particles = this.particles.filter((particle) => particle.alive);
    this.texts = this.texts.filter((text) => text.alive);
    this.absorptions = this.absorptions.filter((effect) => effect.alive);
  }

  draw(ctx: CanvasRenderingContext2D): void {
    for (const particle of this.particles) particle.draw(ctx);
    for (const text of this.texts) text.draw(ctx);
    for (const absorption of this.absorptions) absorption.draw(ctx);
  }

  clear(): void {
    this.particles = [];
    this.texts = [];
    this.absorptions = [];
  }
}
