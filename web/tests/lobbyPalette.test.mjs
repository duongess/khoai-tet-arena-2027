import assert from "node:assert/strict";
import test from "node:test";

import { PLAYER_COLORS } from "../src/lib/colors.ts";

function luminance(hex) {
  const channels = [1, 3, 5].map((index) => {
    const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

test("lobby palette has 25 distinct colors visible against ruled paper", () => {
  assert.equal(PLAYER_COLORS.length, 25);
  assert.equal(new Set(PLAYER_COLORS).size, 25);
  const paper = luminance("#F8F6F1");
  for (const color of PLAYER_COLORS) {
    assert.match(color, /^#[0-9A-F]{6}$/);
    assert.ok((paper + 0.05) / (luminance(color) + 0.05) >= 4.0, color);
  }
});
