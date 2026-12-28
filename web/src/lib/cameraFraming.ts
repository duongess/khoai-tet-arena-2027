/** Fit the prematch emblem and timer in backing pixels, leaving room for phone HUD chrome. */
export function prematchCameraZoom(width: number, height: number, pixelRatio: number): number {
  return Math.max(0.01, Math.min(
    (width - 32 * pixelRatio) / 820,
    (height - 160 * pixelRatio) / 650,
  ));
}

export function shouldFocusPrematch(phase: string, enabled: boolean, cssWidth: number): boolean {
  return enabled && cssWidth <= 900 && (phase === "lobby" || phase === "countdown");
}
