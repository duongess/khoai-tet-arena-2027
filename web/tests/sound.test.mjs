import assert from "node:assert/strict";
import test from "node:test";

import { SoundEngine } from "../src/lib/sound.ts";

test("audio context is lazy, muted by default, and cues use oscillators", async () => {
  const originalWindow = globalThis.window;
  let contexts = 0;
  let oscillators = 0;
  class FakeAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    constructor() { contexts += 1; }
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
    createGain() {
      return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {}, disconnect() {} };
    }
    createOscillator() {
      oscillators += 1;
      return { frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {}, disconnect() {}, start() {}, stop() {} };
    }
  }
  globalThis.window = { AudioContext: FakeAudioContext };
  try {
    const sound = new SoundEngine();
    sound.play("pellet");
    assert.equal(contexts, 0);
    assert.equal(oscillators, 0);
    assert.equal(await sound.setMuted(false), false);
    assert.equal(contexts, 1);
    for (const cue of ["pellet", "split", "eject", "pickup", "npcHit", "start", "countdown", "end"]) {
      sound.play(cue);
    }
    assert.ok(oscillators >= 8);
    await sound.setMuted(true);
    const before = oscillators;
    sound.play("pellet");
    assert.equal(oscillators, before);
    sound.close();
  } finally {
    globalThis.window = originalWindow;
  }
});
