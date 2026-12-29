import assert from "node:assert/strict";
import test from "node:test";

import { SoundEngine } from "../src/lib/sound.ts";

test("audio context is lazy, unmuted by default, and cues use oscillators", async () => {
  const originalWindow = globalThis.window;
  let contexts = 0;
  let oscillators = 0;
  let buffers = 0;
  const frequencies = [];
  const originalPerformance = globalThis.performance;
  let now = 0;
  class FakeAudioContext {
    state = "running";
    currentTime = 0;
    sampleRate = 22050;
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
      return { frequency: { setValueAtTime(value) { frequencies.push(value); }, exponentialRampToValueAtTime() {} },
        connect() {}, disconnect() {}, start() {}, stop() {} };
    }
    createBuffer(_channels, length) {
      buffers += 1;
      return { getChannelData() { return new Float32Array(length); } };
    }
    createBufferSource() {
      return { connect() {}, disconnect() {}, start() {}, stop() {} };
    }
  }
  globalThis.window = { AudioContext: FakeAudioContext };
  globalThis.performance = { now: () => now };
  try {
    const sound = new SoundEngine();
    sound.play("pellet");
    assert.equal(contexts, 0);
    assert.equal(oscillators, 0);
    assert.equal(sound.muted, false);
    assert.equal(await sound.unlock(), true);
    assert.equal(sound.muted, false);
    sound.play("pellet");
    assert.equal(oscillators, 1);
    await sound.setMuted(true);
    const beforeMutedCue = oscillators;
    sound.play("split");
    assert.equal(oscillators, beforeMutedCue);
    assert.equal(await sound.setMuted(false), false);
    assert.equal(contexts, 1);
    const tickPitches = [];
    for (const second of [3, 2, 1]) {
      now += 1000;
      sound.play("prestartTick", second);
      tickPitches.push(frequencies.at(-1));
    }
    assert.ok(tickPitches[0] < tickPitches[1] && tickPitches[1] < tickPitches[2]);
    for (const cue of ["pellet", "split", "eject", "pickup", "npcHit", "start", "countdown", "end"]) {
      sound.play(cue);
    }
    for (const cue of ["chomperDefeated", "ghostReturn", "orbExplosion", "shellImpact"]) {
      sound.play(cue, cue === "shellImpact" ? 400 : undefined);
    }
    const beforeStar = oscillators;
    sound.play("starWhoosh");
    sound.play("starBlast");
    assert.ok(oscillators >= beforeStar + 3);
    assert.ok(oscillators >= 8);
    sound.play("firework");
    sound.play("applause");
    assert.ok(buffers >= 10);
    await sound.setMuted(true);
    const before = oscillators;
    sound.play("starBlast");
    assert.equal(oscillators, before);
    sound.close();
  } finally {
    globalThis.window = originalWindow;
    globalThis.performance = originalPerformance;
  }
});
