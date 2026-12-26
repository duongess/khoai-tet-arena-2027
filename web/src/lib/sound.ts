/** Small, browser-generated cues. No audio assets or network requests. */
export type SoundCue = "pellet" | "split" | "eject" | "pickup" | "npcHit" | "start" | "countdown" | "end";

type Note = { at: number; from: number; to: number; duration: number; level: number; shape?: OscillatorType };

const CUES: Record<SoundCue, Note[]> = {
  pellet: [{ at: 0, from: 660, to: 880, duration: 0.055, level: 0.018 }],
  split: [{ at: 0, from: 360, to: 220, duration: 0.16, level: 0.03, shape: "triangle" },
    { at: 0.065, from: 520, to: 350, duration: 0.12, level: 0.018 }],
  eject: [{ at: 0, from: 550, to: 250, duration: 0.12, level: 0.025, shape: "triangle" }],
  pickup: [{ at: 0, from: 520, to: 660, duration: 0.09, level: 0.025 },
    { at: 0.09, from: 780, to: 950, duration: 0.12, level: 0.025 }],
  npcHit: [{ at: 0, from: 230, to: 125, duration: 0.17, level: 0.035, shape: "triangle" }],
  start: [{ at: 0, from: 440, to: 550, duration: 0.13, level: 0.025 },
    { at: 0.13, from: 660, to: 825, duration: 0.19, level: 0.028 }],
  countdown: [{ at: 0, from: 680, to: 680, duration: 0.075, level: 0.022 }],
  end: [{ at: 0, from: 660, to: 520, duration: 0.17, level: 0.025 },
    { at: 0.17, from: 440, to: 330, duration: 0.23, level: 0.024 }],
};

const MIN_GAP_MS: Record<SoundCue, number> = {
  pellet: 140, split: 250, eject: 120, pickup: 170,
  npcHit: 400, start: 500, countdown: 500, end: 500,
};

export class SoundEngine {
  muted = true;
  private context: AudioContext | null = null;
  private lastPlayed = new Map<SoundCue, number>();

  /** Call from a button gesture so mobile browsers can unlock AudioContext. */
  async setMuted(muted: boolean): Promise<boolean> {
    if (muted) {
      this.muted = true;
      return true;
    }
    if (typeof window === "undefined" || !window.AudioContext) return true;
    try {
      this.context ??= new window.AudioContext();
      await this.context.resume();
      this.muted = false;
    } catch {
      this.muted = true;
    }
    return this.muted;
  }

  play(cue: SoundCue): void {
    const context = this.context;
    if (this.muted || !context || context.state !== "running") return;
    const now = performance.now();
    if (now - (this.lastPlayed.get(cue) ?? -Infinity) < MIN_GAP_MS[cue]) return;
    this.lastPlayed.set(cue, now);
    for (const note of CUES[cue]) {
      const start = context.currentTime + note.at;
      const stop = start + note.duration;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = note.shape ?? "sine";
      oscillator.frequency.setValueAtTime(note.from, start);
      oscillator.frequency.exponentialRampToValueAtTime(note.to, stop);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(note.level, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, stop);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(stop + 0.01);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    }
  }

  close(): void {
    this.muted = true;
    if (this.context) void this.context.close();
    this.context = null;
  }
}
