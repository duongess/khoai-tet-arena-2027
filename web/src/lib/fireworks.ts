/** Screen-space celebration particles; no image or network assets. */
interface Particle {
  x: number; y: number; vx: number; vy: number;
  age: number; life: number; color: string;
}

const COLORS = ["#B4232F", "#17628F", "#6C2A8B", "#A45513", "#16765A"];

export class Fireworks {
  private particles: Particle[] = [];
  private untilBurst = 0;

  clear(): void {
    this.particles = [];
    this.untilBurst = 0;
  }

  draw(ctx: CanvasRenderingContext2D, width: number, height: number, dt: number): void {
    this.untilBurst -= dt;
    if (this.untilBurst <= 0) {
      this.burst(width, height);
      this.untilBurst = 0.65 + Math.random() * 0.55;
    }
    this.particles = this.particles.filter((particle) => particle.age < particle.life);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const particle of this.particles) {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 80 * dt;
      ctx.globalAlpha = Math.max(0, 1 - particle.age / particle.life);
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private burst(width: number, height: number): void {
    const x = width * (0.18 + Math.random() * 0.64);
    const y = height * (0.16 + Math.random() * 0.48);
    const color = COLORS[Math.floor(Math.random() * COLORS.length)];
    for (let index = 0; index < 24; index += 1) {
      const angle = Math.PI * 2 * index / 24 + Math.random() * 0.12;
      const speed = 45 + Math.random() * 95;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        age: 0, life: 0.65 + Math.random() * 0.55, color });
    }
    if (this.particles.length > 120) this.particles.splice(0, this.particles.length - 120);
  }
}
