/** Small local visual effects. Coordinates use the caller's current canvas space. */
export class Particle {
  age = 0;

  constructor(
    public x: number,
    public y: number,
    public vx: number,
    public vy: number,
    public color: string,
    public radius = 3,
    public lifetime = 0.5,
  ) {}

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

  constructor(
    public x: number,
    public y: number,
    public text: string,
    public color = "#ffffff",
    public lifetime = 0.8,
    public riseSpeed = 35,
  ) {}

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

export class EffectsManager {
  private particles: Particle[] = [];
  private texts: FloatingText[] = [];

  addParticle(particle: Particle): void {
    if (this.particles.length >= 300) this.particles.shift();
    this.particles.push(particle);
  }

  addFloatingText(text: FloatingText): void {
    if (this.texts.length >= 50) this.texts.shift();
    this.texts.push(text);
  }

  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    for (const particle of this.particles) particle.update(dt);
    for (const text of this.texts) text.update(dt);
    this.particles = this.particles.filter((particle) => particle.alive);
    this.texts = this.texts.filter((text) => text.alive);
  }

  draw(ctx: CanvasRenderingContext2D): void {
    for (const particle of this.particles) particle.draw(ctx);
    for (const text of this.texts) text.draw(ctx);
  }

  clear(): void {
    this.particles = [];
    this.texts = [];
  }
}
