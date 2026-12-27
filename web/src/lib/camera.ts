import { CAMERA_SMOOTHING } from "./balance";

export interface Point { x: number; y: number }

/** World coordinates are centered in the viewport; zoom is pixels per world unit. */
export class Camera {
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  zoom: number;
  followSpeed = CAMERA_SMOOTHING.follow;

  private shakeTime = 0;
  private shakeDuration = 0;
  private shakeStrength = 0;
  private offsetX = 0;
  private offsetY = 0;

  constructor(x = 0, y = 0, zoom = 1) {
    this.x = this.targetX = x;
    this.y = this.targetY = y;
    this.zoom = Number.isFinite(zoom) ? Math.max(0.01, zoom) : 1;
  }

  setTarget(x: number, y: number): void {
    if (Number.isFinite(x) && Number.isFinite(y)) {
      this.targetX = x;
      this.targetY = y;
    }
  }

  /** Keep the viewport aligned with positions already interpolated for this frame. */
  followInterpolated(x: number, y: number): void {
    this.setTarget(x, y);
    this.x = this.targetX;
    this.y = this.targetY;
  }

  setZoom(zoom: number): void {
    if (Number.isFinite(zoom)) this.zoom = Math.max(0.01, zoom);
  }

  /** Advance follow and shake animation by elapsed seconds. */
  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const blend = 1 - Math.exp(-this.followSpeed * dt);
    this.x += (this.targetX - this.x) * blend;
    this.y += (this.targetY - this.y) * blend;
    this.shakeTime = Math.max(0, this.shakeTime - dt);
    const strength = this.shakeDuration ? this.shakeStrength * this.shakeTime / this.shakeDuration : 0;
    this.offsetX = (Math.random() * 2 - 1) * strength;
    this.offsetY = (Math.random() * 2 - 1) * strength;
  }

  shake(strength = 8, duration = 0.25): void {
    if (strength <= 0 || duration <= 0) return;
    this.shakeStrength = strength;
    this.shakeDuration = this.shakeTime = duration;
  }

  worldToScreen(point: Point, width: number, height: number): Point {
    return {
      x: (point.x - this.x) * this.zoom + width / 2 + this.offsetX,
      y: (point.y - this.y) * this.zoom + height / 2 + this.offsetY,
    };
  }

  screenToWorld(point: Point, width: number, height: number): Point {
    return {
      x: (point.x - width / 2 - this.offsetX) / this.zoom + this.x,
      y: (point.y - height / 2 - this.offsetY) / this.zoom + this.y,
    };
  }

  applyTransform(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.translate(width / 2 + this.offsetX, height / 2 + this.offsetY);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.x, -this.y);
  }
}
