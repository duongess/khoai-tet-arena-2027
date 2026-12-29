/** Small, browser-generated cues. No audio assets or network requests. */
export type SoundCue = "pellet" | "split" | "eject" | "pickup" | "npcHit" | "start" | "prestartTick" | "countdown" | "end" | "celebration" | "firework" | "applause" | "chomperDefeated" | "ghostReturn" | "orbExplosion" | "shellImpact" | "starWhoosh" | "starBlast";

type Note = { at: number; from: number; to: number; duration: number; level: number; shape?: OscillatorType };

const CUES: Record<SoundCue, Note[]> = {
  pellet: [{ at: 0, from: 660, to: 880, duration: 0.055, level: 0.018 }],
  split: [{ at: 0, from: 360, to: 220, duration: 0.16, level: 0.03, shape: "triangle" },
    { at: 0.065, from: 520, to: 350, duration: 0.12, level: 0.018 }],
  eject: [{ at: 0, from: 550, to: 250, duration: 0.12, level: 0.025, shape: "triangle" }],
  pickup: [{ at: 0, from: 520, to: 660, duration: 0.09, level: 0.025 },
    { at: 0.09, from: 780, to: 950, duration: 0.12, level: 0.025 }],
  npcHit: [{ at: 0, from: 230, to: 125, duration: 0.17, level: 0.035, shape: "triangle" }],
  chomperDefeated: [{ at: 0, from: 850, to: 620, duration: 0.13, level: 0.025, shape: "square" },
    { at: 0.13, from: 600, to: 300, duration: 0.19, level: 0.023, shape: "square" },
    { at: 0.32, from: 270, to: 95, duration: 0.21, level: 0.018, shape: "triangle" }],
  ghostReturn: [{ at: 0, from: 500, to: 790, duration: 0.32, level: 0.018 },
    { at: 0.13, from: 730, to: 1080, duration: 0.37, level: 0.012 }],
  orbExplosion: [{ at: 0, from: 145, to: 55, duration: 0.38, level: 0.07, shape: "triangle" },
    { at: 0.015, from: 85, to: 42, duration: 0.16, level: 0.035, shape: "sawtooth" }],
  shellImpact: [{ at: 0, from: 550, to: 260, duration: 0.13, level: 0.038, shape: "triangle" },
    { at: 0.08, from: 340, to: 450, duration: 0.16, level: 0.018 }],
  starWhoosh: [{ at: 0, from: 950, to: 220, duration: 0.42, level: 0.012, shape: "sawtooth" }],
  starBlast: [{ at: 0, from: 180, to: 48, duration: 0.3, level: 0.075, shape: "triangle" },
    { at: 0.018, from: 410, to: 125, duration: 0.14, level: 0.027, shape: "square" }],
  start: [{ at: 0, from: 660, to: 880, duration: 0.18, level: 0.035 },
    { at: 0.08, from: 880, to: 1109, duration: 0.25, level: 0.032 },
    { at: 0.16, from: 1320, to: 1760, duration: 0.32, level: 0.026 }],
  prestartTick: [{ at: 0, from: 660, to: 540, duration: 0.085, level: 0.027, shape: "triangle" }],
  countdown: [{ at: 0, from: 760, to: 570, duration: 0.09, level: 0.03, shape: "triangle" }],
  end: [{ at: 0, from: 660, to: 520, duration: 0.17, level: 0.025 },
    { at: 0.17, from: 440, to: 330, duration: 0.23, level: 0.024 }],
  celebration: [{ at: 0, from: 523, to: 659, duration: 0.22, level: 0.045 },
    { at: 0.12, from: 659, to: 784, duration: 0.24, level: 0.045 },
    { at: 0.24, from: 784, to: 1047, duration: 0.38, level: 0.05 },
    { at: 0.36, from: 1047, to: 1319, duration: 0.42, level: 0.035 }],
  firework: [], applause: [],
};

const MIN_GAP_MS: Record<SoundCue, number> = {
  pellet: 140, split: 250, eject: 120, pickup: 170,
  npcHit: 400, start: 500, prestartTick: 500, countdown: 500, end: 500,
  celebration: 2500, firework: 650, applause: 2500,
  chomperDefeated: 180, ghostReturn: 250, orbExplosion: 280, shellImpact: 120,
  starWhoosh: 550, starBlast: 180,
};

export class SoundEngine {
  muted = false;
  private context: AudioContext | null = null;
  private lastPlayed = new Map<SoundCue, number>();

  /** Resume from a pointer or keyboard gesture, including while muted. */
  async unlock(): Promise<boolean> {
    if (typeof window === "undefined" || !window.AudioContext) return false;
    try {
      this.context ??= new window.AudioContext();
      await this.context.resume();
      return this.context.state === "running";
    } catch {
      return false;
    }
  }

  async setMuted(muted: boolean): Promise<boolean> {
    if (muted) {
      this.muted = true;
      return true;
    }
    this.muted = !(await this.unlock());
    return this.muted;
  }

  play(cue: SoundCue, seconds?: number): void {
    const context = this.context;
    if (this.muted || !context || context.state !== "running") return;
    const now = performance.now();
    if (now - (this.lastPlayed.get(cue) ?? -Infinity) < MIN_GAP_MS[cue]) return;
    this.lastPlayed.set(cue, now);
    if (cue === "firework") {
      this.noiseBurst(context, 0, 0.10, 0.035);
      return;
    }
    if (cue === "applause") {
      for (let index = 0; index < 9; index += 1) {
        this.noiseBurst(context, index * 0.095 + Math.random() * 0.04, 0.055, 0.012);
      }
      return;
    }
    if (cue === "ghostReturn") this.noiseBurst(context, 0, 0.23, 0.006);
    if (cue === "orbExplosion") this.noiseBurst(context, 0, 0.14, 0.023);
    if (cue === "starWhoosh") this.noiseBurst(context, 0, 0.38, 0.018);
    if (cue === "starBlast") this.noiseBurst(context, 0, 0.2, 0.045);
    const finalBeat = (cue === "prestartTick" || cue === "countdown") && seconds !== undefined && seconds <= 3;
    const pitch = finalBeat ? 1 + (4 - Math.max(1, seconds)) * 0.18 :
      cue === "shellImpact" ? Math.max(0.8, Math.min(1.35, (seconds ?? 220) / 240)) : 1;
    for (const note of CUES[cue]) {
      const start = context.currentTime + note.at;
      const stop = start + note.duration;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = note.shape ?? "sine";
      oscillator.frequency.setValueAtTime(note.from * pitch, start);
      oscillator.frequency.exponentialRampToValueAtTime(note.to * pitch, stop);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(note.level * (finalBeat ? 1.35 : 1), start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, stop);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(stop + 0.01);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    }
  }

  private noiseBurst(context: AudioContext, delay: number, duration: number, level: number): void {
    const sampleRate = context.sampleRate;
    const buffer = context.createBuffer(1, Math.ceil(sampleRate * duration), sampleRate);
    const samples = buffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = Math.random() * 2 - 1;
    }
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    const start = context.currentTime + delay;
    gain.gain.setValueAtTime(level, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(gain);
    gain.connect(context.destination);
    source.start(start);
    source.stop(start + duration);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
  }

  close(): void {
    if (this.context) void this.context.close();
    this.context = null;
  }
}
