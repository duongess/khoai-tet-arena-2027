import assert from "node:assert/strict";
import test from "node:test";

import { detectLiveEvents } from "../src/lib/liveEvents.ts";

const inventory = () => ({ mushroom: false, magnet: false, skip: false, reverse: false, shooting_star: false });
const cell = (id, mass = 100, x = 100, y = 100) =>
  ({ id, mass, x, y, effectiveRadius: 22, ownerId: "a", vx: 0, vy: 0, mergeAt: 0 });
const player = (id, overrides = {}) => ({
  sessionId: id, name: id, color: "#fff", isConnected: true, isBot: false,
  cells: [cell(1)], maxMass: 100, score: 100, inventory: inventory(),
  activeEffects: {}, armedTotem: false, shieldTimeLeft: 0, starFlying: false,
  starLandedAtMs: -1000, ...overrides,
});
const state = (overrides = {}) => ({
  type: "state", phase: "playing", botCount: 0, timeLeft: 30, worldTimeMs: 1_000,
  foods: [], pickups: [], npcs: [], players: [player("a")], airdrop: null, ...overrides,
});
const kinds = (before, after, scope) => detectLiveEvents(before, after, scope).map((event) => event.kind);

test("phase changes give one start/end cue even when rematch resets world time", () => {
  assert.deepEqual(kinds(state({ phase: "lobby", worldTimeMs: 9_000 }), state()), ["start"]);
  assert.deepEqual(kinds(state(), state({ phase: "ended" })), ["end"]);
  assert.deepEqual(kinds(null, state()), []);
});

test("countdown sounds once per crossed second and ignores the lobby", () => {
  assert.deepEqual(kinds(state({ timeLeft: 10.1 }), state({ timeLeft: 9.99 })), ["countdown"]);
  assert.deepEqual(kinds(state({ timeLeft: 9.99 }), state({ timeLeft: 9.5 })), []);
  assert.deepEqual(kinds(state({ timeLeft: 0.2 }), state({ timeLeft: 0 })), []);
});

test("prestart ticks include ten through one and playing starts with one chime", () => {
  const lobby = state({ phase: "lobby", countdownLeft: 0, worldTimeMs: 0 });
  const ten = state({ phase: "countdown", countdownLeft: 10, worldTimeMs: 0 });
  assert.deepEqual(detectLiveEvents(lobby, ten).map(({ kind, seconds }) => [kind, seconds]),
    [["prestartTick", 10]]);
  for (const second of [9, 3, 2, 1]) {
    const before = state({ phase: "countdown", countdownLeft: second + 0.01, worldTimeMs: 0 });
    const after = state({ phase: "countdown", countdownLeft: second, worldTimeMs: 0 });
    assert.deepEqual(detectLiveEvents(before, after).map(({ kind, seconds }) => [kind, seconds]),
      [["prestartTick", second]]);
  }
  assert.deepEqual(kinds(ten, state({ phase: "playing", countdownLeft: 0, timeLeft: 60 })), ["start"]);
});

test("final ten ticks report the displayed seconds", () => {
  for (const second of [10, 3, 2, 1]) {
    const before = state({ timeLeft: second + 0.01 });
    const after = state({ timeLeft: second });
    assert.deepEqual(detectLiveEvents(before, after).map(({ kind, seconds }) => [kind, seconds]),
      [["countdown", second]]);
  }
});

test("new human and changed score leader produce feed moments", () => {
  const before = state({ players: [player("a", { score: 120 })] });
  const after = state({ players: [player("a", { score: 120 }), player("b", { score: 130 }),
    player("bot", { isBot: true, score: 90 })] });
  assert.deepEqual(kinds(before, after), ["joined", "leader"]);
});

test("disappearing event boxes and collected powerups use existing snapshots", () => {
  const eventBox = { id: 8, x: 100, y: 100, mass: 36, kind: "event", variant: "ghost" };
  const powerup = { id: 9, x: 100, y: 100, mass: 36, kind: "powerup", variant: "magnet" };
  const before = state({ pickups: [eventBox, powerup] });
  const after = state({ players: [player("a", { inventory: { ...inventory(), magnet: true } })],
    npcs: [{ id: 10, x: 101, y: 100, kind: "ghost", ownerId: "a" }] });
  const events = detectLiveEvents(before, after);
  assert.deepEqual(events.map((entry) => entry.kind), ["event", "pickup"]);
  assert.match(events[0].text, /a triggered Lantern Ghost/);
});

test("a newly opened Event Box reports its rolled NPC", () => {
  const before = state({ pickups: [{ id: 8, x: 100, y: 100, mass: 36,
    kind: "event", variant: "event_box" }] });
  const after = state({ npcs: [{ id: 10, x: 101, y: 100, kind: "pacman", ownerId: "a" }] });
  assert.match(detectLiveEvents(before, after)[0].text, /a triggered Chomper/);
});

test("passive Totem pickup produces a pickup moment without an inventory slot", () => {
  const before = state();
  const after = state({ players: [player("a", { armedTotem: true })] });
  assert.deepEqual(kinds(before, after), ["pickup"]);
  assert.equal(Object.keys(after.players[0].inventory).length, 5);
});

test("totem rescue, split, and marked NPC impacts are distinguished", () => {
  const before = state({ players: [player("a", { armedTotem: true })] });
  const rescue = state({ players: [player("a", { cells: [cell(2, 80)], shieldTimeLeft: 3 })] });
  assert.deepEqual(kinds(before, rescue), ["totem"]);
  const split = state({ players: [player("a", { cells: [cell(1, 50), cell(3, 50)] })] });
  assert.deepEqual(kinds(state(), split), ["split"]);
  const npc = [{ id: 7, x: 105, y: 100, kind: "koopa_shell", ownerId: "b" }];
  const impact = [{ ...npc[0], event: "impact", eventAtMs: 900, impactSpeed: 300 }];
  assert.deepEqual(kinds(state({ npcs: npc }), state({ npcs: impact,
    players: [player("a", { cells: [cell(1, 75)] })] })), ["shellImpact"]);
});

test("Shooting Star flight and landing each produce one local audio moment", () => {
  const before = state();
  const flying = state({ worldTimeMs: 1100, players: [player("a", { starFlying: true })] });
  const landed = state({ worldTimeMs: 1200, players: [player("a", { starLandedAtMs: 1150 })] });
  assert.deepEqual(kinds(before, flying), ["starWhoosh"]);
  assert.deepEqual(kinds(flying, landed), ["starBlast"]);
  assert.deepEqual(kinds(landed, landed), []);
});

test("NPC state markers trigger one matching cue per event", () => {
  const oldNpc = { id: 9, x: 100, y: 100, kind: "pacman", ownerId: "a", eventAtMs: 0 };
  const defeated = { ...oldNpc, event: "defeated", eventAtMs: 1000, state: "defeated" };
  const before = state({ npcs: [oldNpc] });
  const after = state({ npcs: [defeated] });
  assert.deepEqual(kinds(before, after), ["chomperDefeated"]);
  assert.deepEqual(kinds(after, after), []);
  assert.deepEqual(kinds(before, state({ npcs: [{ ...oldNpc, kind: "chain_chomp",
    event: "exploded", eventAtMs: 1000 }] })), ["orbExplosion"]);
});

test("pellet cue is scoped to a player or shared TV view", () => {
  const food = { id: 4, x: 100, y: 100, mass: 4, color: "#fff" };
  const before = state({ foods: [food] });
  const after = state({ players: [player("a", { cells: [cell(1, 104)] })] });
  assert.deepEqual(kinds(before, after, "a"), ["pellet"]);
  assert.deepEqual(kinds(before, after, true), ["pellet"]);
  assert.deepEqual(kinds(before, after, "other"), []);
});
