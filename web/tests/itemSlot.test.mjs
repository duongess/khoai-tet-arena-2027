import assert from "node:assert/strict";
import test from "node:test";

import { itemSlotAction } from "../src/lib/itemSlot.ts";

const items = ["mushroom", "magnet", "skip", "reverse", "shooting_star"];
const player = {
  inventory: Object.fromEntries(items.map((item) => [item, true])),
  starFlying: false,
};

test("active item presses cancel before using a newly collected ready slot", () => {
  for (const item of items) {
    assert.equal(itemSlotAction(player, item, true, true), "cancel", item);
    assert.equal(itemSlotAction(player, item, false, true), "use", item);
  }
  assert.equal(itemSlotAction({ ...player, starFlying: true }, "shooting_star", false, true), "cancel");
  assert.equal(itemSlotAction(player, "reverse", true, false), null);
});
