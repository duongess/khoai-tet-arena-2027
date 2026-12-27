import assert from "node:assert/strict";
import test from "node:test";

import { ArenaRenderer } from "../src/lib/renderer.ts";

test("ruled paper is cached and contains no vertical ruling", () => {
  const originalDocument = globalThis.document;
  const strokes = [];
  let rulingStart = null;
  let paperBuilds = 0;
  let drawCalls = 0;
  const paperContext = {
    fillRect() {}, beginPath() {}, stroke() {}, strokeRect() {}, fillText() {},
    save() {}, restore() {}, bezierCurveTo() {}, setLineDash() {},
    moveTo(x, y) {
      if (this.strokeStyle === "rgba(114,139,164,0.25)") rulingStart = [x, y];
    },
    lineTo(x, y) {
      if (this.strokeStyle === "rgba(114,139,164,0.25)") strokes.push([rulingStart, [x, y]]);
    },
    quadraticCurveTo() {},
    createRadialGradient() {
      return { addColorStop() {} };
    },
  };
  const paperCanvas = {
    set width(value) { paperBuilds += 1; this._width = value; },
    get width() { return this._width; },
    height: 0,
    getContext() { return paperContext; },
  };
  const screenContext = {
    save() {}, restore() {}, setTransform() {}, fillRect() {},
    drawImage() { drawCalls += 1; },
  };
  const canvas = { width: 400, height: 300, getContext() { return screenContext; } };
  globalThis.document = { createElement() { return paperCanvas; } };
  try {
    const renderer = new ArenaRenderer(canvas, { mapW: 240, mapH: 160 });
    assert.equal(paperBuilds, 1);
    assert.ok(strokes.length > 0);
    assert.ok(strokes.every(([from, to]) => from[1] === to[1]));
    const snapshot = { foods: [], pickups: [], npcs: [], players: [], airdrop: null };
    const camera = { applyTransform() {} };
    renderer.render(snapshot, camera, 240, 160);
    renderer.render(snapshot, camera, 240, 160);
    renderer.setPaperSize(240, 160);
    assert.equal(drawCalls, 2);
    assert.equal(paperBuilds, 1);
  } finally {
    globalThis.document = originalDocument;
  }
});
