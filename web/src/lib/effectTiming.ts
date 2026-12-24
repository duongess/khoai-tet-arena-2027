import type { EffectTimingDTO } from "./types";

/** Interpolate server match time from the local receipt of a state snapshot. */
export function effectCountdown(
  effect: EffectTimingDTO,
  worldTimeMs: number,
  receivedAtMs: number,
  nowMs: number,
): { remainingMs: number; progress: number } {
  const elapsed = Math.max(0, nowMs - receivedAtMs);
  const remainingMs = Math.max(0, effect.expiresAtMs - worldTimeMs - elapsed);
  const progress = effect.durationMs > 0
    ? Math.max(0, Math.min(1, remainingMs / effect.durationMs)) : 0;
  return { remainingMs, progress };
}
