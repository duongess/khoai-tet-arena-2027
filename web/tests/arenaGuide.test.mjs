import assert from "node:assert/strict";
import test from "node:test";

import { ARENA_GUIDE, ARENA_GUIDE_SECTIONS, guideKeyForPickup } from "../src/lib/arenaGuide.ts";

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

test("the guide groups personal items, Event Box NPCs, and one generic surprise event", () => {
  assert.deepEqual(ARENA_GUIDE_SECTIONS.map((section) => [section.key, section.title]), [
    ["personal", "Vật phẩm cá nhân"], ["event-box", "Event Box"], ["events", "Sự kiện"],
  ]);
  assert.deepEqual(ARENA_GUIDE_SECTIONS[0].entryKeys,
    ["mushroom", "magnet", "skip", "reverse", "shooting_star", "totem"]);
  assert.deepEqual(ARENA_GUIDE_SECTIONS[1].entryKeys,
    ["event", "ghost", "chain_chomp", "koopa_shell", "pacman"]);
  assert.equal(ARENA_GUIDE_SECTIONS[2].note.name, "Sự kiện bất ngờ");
  assert.equal(ARENA_GUIDE_SECTIONS[2].note.description,
    "Thỉnh thoảng sẽ có một sự kiện bất kỳ xảy ra trên sân — hãy chú ý thông báo và mũi tên trên màn hình.");
  assert.doesNotMatch(JSON.stringify(ARENA_GUIDE_SECTIONS[2]), /airdrop|thả vật phẩm/i);
  assert.match(ARENA_GUIDE.find((entry) => entry.key === "event").description, /bốn NPC.*sự kiện bất ngờ/);
});

test("Reverse uses two curved diagonal arrows with a hard shadow", () => {
  const reverse = ARENA_GUIDE.find((entry) => entry.key === "reverse");
  assert.equal(reverse.shadowOffset, 2);
  assert.equal((reverse.path.match(/\bM/g) ?? []).length, 2);
  assert.ok((reverse.path.match(/\bC/g) ?? []).length >= 2);
  assert.match(reverse.path, /L37 7/);
  assert.match(reverse.path, /L3 33/);
});

test("NPC guide text describes the current combat rules", () => {
  const npc = (key) => ARENA_GUIDE.find((entry) => entry.key === key);
  assert.match(npc("pacman").description, /640/);
  assert.match(npc("pacman").description, /không tự về/);
  assert.match(npc("chain_chomp").description, /320/);
  assert.match(npc("chain_chomp").description, /200/);
  assert.match(npc("koopa_shell").description, /15%/);
  assert.match(npc("koopa_shell").description, /Magnet/);
});
