import assert from "node:assert/strict";
import test from "node:test";

import { effectCountdown } from "../src/lib/effectTiming.ts";

const effect = { expiresAtMs: 15_000, durationMs: 10_000 };

test("countdown progresses smoothly and removes expired time", () => {
  assert.deepEqual(effectCountdown(effect, 5_000, 100, 100), { remainingMs: 10_000, progress: 1 });
  assert.deepEqual(effectCountdown(effect, 5_000, 100, 5_100), { remainingMs: 5_000, progress: 0.5 });
  assert.deepEqual(effectCountdown(effect, 5_000, 100, 10_100), { remainingMs: 0, progress: 0 });
});

test("a reconnect snapshot establishes a fresh authoritative anchor", () => {
  assert.deepEqual(effectCountdown(effect, 12_000, 20_000, 21_000), { remainingMs: 2_000, progress: 0.2 });
  assert.deepEqual(effectCountdown(effect, 12_000, 20_000, 25_000), { remainingMs: 0, progress: 0 });
});
