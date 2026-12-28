import assert from "node:assert/strict";
import test from "node:test";

import { AbsorbEffect, detectAbsorptions } from "../src/lib/effects.ts";
import { prematchCameraZoom, shouldFocusPrematch } from "../src/lib/cameraFraming.ts";
import { interpolateSnapshot, SnapshotInterpolator } from "../src/lib/renderer.ts";

const cell = (id, mass, x, ownerId) => ({
  id, mass, x, y: 100, ownerId, effectiveRadius: Math.sqrt(mass) * 2.2,
  vx: 0, vy: 0, mergeAt: 0,
});
const player = (sessionId, cells) => ({
  sessionId, name: sessionId, color: "#E76F51", isConnected: true, isBot: false,
  cells, score: 100, maxMass: 100, inventory: {}, activeEffects: {},
  armedTotem: false, shieldTimeLeft: 0,
});
const state = (players, worldTimeMs = 1_000) => ({
  type: "state", phase: "playing", worldTimeMs, players, botCount: 0,
  timeLeft: 30, foods: [], pickups: [], npcs: [], airdrop: null,
});

test("portrait prematch framing enlarges center art without clipping it", () => {
  const width = 393 * 1.5;
  const height = 800 * 1.5;
  const focusZoom = prematchCameraZoom(width, height, 1.5);
  const fullMapZoom = Math.min((width - 48) / 3600, (height - 48) / 2400);
  assert.ok(focusZoom > fullMapZoom * 3);
  assert.ok(780 * focusZoom < width - 16);
  assert.equal(shouldFocusPrematch("lobby", true, 393), true);
  assert.equal(shouldFocusPrematch("countdown", true, 800), true);
  assert.equal(shouldFocusPrematch("playing", true, 393), false);
  assert.equal(shouldFocusPrematch("countdown", true, 1200), false);
  assert.equal(shouldFocusPrematch("countdown", false, 393), false);
});

test("interpolation follows stable IDs without delaying a new cell", () => {
  const before = state([player("a", [cell(1, 100, 100, "a")])]);
  const after = state([player("a", [cell(1, 100, 120, "a"), cell(3, 50, 150, "a")])], 1_033);
  const middle = interpolateSnapshot(before, after, 0.5);
  assert.equal(middle.players[0].cells[0].x, 110);
  assert.equal(middle.players[0].cells[1].x, 150);
  assert.equal(after.players[0].cells[0].x, 120);
});

test("animation frames reuse blended objects and keep source snapshots untouched", () => {
  const before = state([player("a", [cell(1, 100, 100, "a")])]);
  const after = state([player("a", [cell(1, 144, 120, "a")])], 1_033);
  const interpolator = new SnapshotInterpolator();
  interpolator.set(before, after);
  const quarter = interpolator.blend(0.25);
  assert.equal(quarter.players[0].cells[0].x, 105);
  const half = interpolator.blend(0.5);
  assert.strictEqual(half, quarter);
  assert.strictEqual(half.players[0].cells[0], quarter.players[0].cells[0]);
  assert.equal(half.players[0].cells[0].x, 110);
  assert.equal(before.players[0].cells[0].x, 100);
  assert.equal(after.players[0].cells[0].x, 120);

  const next = state([player("a", [cell(1, 144, 140, "a")])], 1_066);
  interpolator.set(half, next);
  assert.notStrictEqual(interpolator.blend(0.5), half);
  assert.equal(half.players[0].cells[0].x, 110);
});

test("PvP disappearance creates one local absorption and fades out", () => {
  const before = state([
    player("small", [cell(1, 100, 100, "small")]),
    player("large", [cell(2, 200, 125, "large")]),
  ]);
  const after = state([
    player("small", [cell(3, 100, 600, "small")]),
    player("large", [cell(2, 300, 130, "large")]),
  ], 1_033);
  const events = detectAbsorptions(before, after);
  assert.equal(events.length, 1);
  assert.equal(events[0].targetCellId, 2);
  const effect = new AbsorbEffect(events[0]);
  effect.update(0.14, after);
  assert.equal(effect.alive, true);
  effect.update(0.15, after);
  assert.equal(effect.alive, false);
  assert.deepEqual(detectAbsorptions(before, { ...after, phase: "ended" }), []);
});

test("own merge and unrelated disappearance do not look like a PvP eat", () => {
  const before = state([
    player("a", [cell(1, 100, 100, "a"), cell(3, 100, 120, "a")]),
    player("b", [cell(2, 100, 600, "b")]),
  ]);
  const after = state([
    player("a", [cell(1, 200, 110, "a")]),
    player("b", [cell(2, 100, 600, "b")]),
  ], 1_033);
  assert.deepEqual(detectAbsorptions(before, after), []);
});

test("a burst of PvP losses produces a bounded number of local absorb effects", () => {
  const victims = Array.from({ length: 5 }, (_, index) => player(`victim-${index}`,
    Array.from({ length: 8 }, (_, cellIndex) =>
      cell(10 + index * 8 + cellIndex, 4, 100, `victim-${index}`))));
  const winner = player("winner", [cell(100, 100, 120, "winner")]);
  const before = state([...victims, winner]);
  const after = state([
    ...victims.map((victim) => player(victim.sessionId, [])),
    player("winner", [cell(100, 300, 120, "winner")]),
  ], 1_033);
  assert.equal(detectAbsorptions(before, after).length, 24);
});
