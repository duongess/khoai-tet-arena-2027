import assert from "node:assert/strict";
import test from "node:test";

import { ARENA_GUIDE, guideKeyForPickup } from "../src/lib/arenaGuide.ts";

test("the shared guide covers every arena pickup and NPC with a compact icon and effect", () => {
  const pickups = ARENA_GUIDE.filter((entry) => entry.group === "pickup");
  const npcs = ARENA_GUIDE.filter((entry) => entry.group === "npc");
  assert.deepEqual(pickups.map((entry) => entry.key),
    ["mushroom", "magnet", "skip", "reverse", "shooting_star", "totem", "event"]);
  assert.deepEqual(npcs.map((entry) => entry.key),
    ["ghost", "chain_chomp", "koopa_shell", "pacman"]);
  for (const entry of ARENA_GUIDE) {
    assert.ok(entry.path.startsWith("M"), `${entry.key} has a silhouette`);
    assert.match(entry.color, /^#[0-9A-F]{6}$/i);
    assert.ok(entry.effect.split(/\s+/).length >= 3 && entry.effect.split(/\s+/).length <= 5);
  }
  assert.ok(ARENA_GUIDE.filter((entry) => entry.key !== "event")
    .every((entry) => "description" in entry && entry.description.length > 60));
  assert.equal(pickups.filter((entry) => entry.key !== "totem" && entry.key !== "event").length, 5);
  assert.match(ARENA_GUIDE.find((entry) => entry.key === "shooting_star").description, /Reverse/);
  assert.equal(guideKeyForPickup("event", "ufo_airdrop"), "event");
  assert.equal(guideKeyForPickup("powerup", "magnet"), "magnet");
});
