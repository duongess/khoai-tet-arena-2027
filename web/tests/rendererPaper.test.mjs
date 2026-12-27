import assert from "node:assert/strict";
import test from "node:test";

import { ArenaRenderer } from "../src/lib/renderer.ts";

const RULE_COLOR = "rgba(91,117,147,0.42)";

function mockContext(strokes, labels, lines) {
  const stack = [];
  return {
    globalAlpha: 1,
    save() {
      stack.push({ globalAlpha: this.globalAlpha, strokeStyle: this.strokeStyle,
        fillStyle: this.fillStyle, lineWidth: this.lineWidth });
    },
    restore() {
      assert.ok(stack.length > 0, "restore must have a matching save");
      Object.assign(this, stack.pop());
    },
    get depth() { return stack.length; },
    fillRect() {}, beginPath() {}, strokeRect() {}, strokeText() {},
    setTransform() {}, translate() {}, scale() {}, setLineDash() {},
    arc() {}, fill() {}, bezierCurveTo() {}, quadraticCurveTo() {}, closePath() {},
    moveTo(x, y) { this.start = [x, y]; },
    lineTo(x, y) {
      if (this.strokeStyle === RULE_COLOR || this.strokeStyle === "rgba(114,139,164,0.25)") {
        lines.push([this.start, [x, y]]);
      }
    },
    stroke() {
      strokes.push({ color: this.strokeStyle, width: this.lineWidth, alpha: this.globalAlpha });
    },
    fillText(text) { labels.push(text); },
    createRadialGradient() { return { addColorStop() {} }; },
  };
}

test("paper marks remain in both camera views after cells split and the cache resets", () => {
  const originalDocument = globalThis.document;
  const paperStrokes = [];
  const screenStrokes = [];
  const paperLines = [];
  const screenLines = [];
  const screenLabels = [];
  let paperBuilds = 0;
  let drawCalls = 0;
  let failCache = false;
  const paperContext = mockContext(paperStrokes, [], paperLines);
  const screenContext = mockContext(screenStrokes, screenLabels, screenLines);
  screenContext.drawImage = () => {
    drawCalls += 1;
    if (failCache) throw new DOMException("Canvas was discarded", "InvalidStateError");
  };
  const paperCanvas = {
    set width(value) { paperBuilds += 1; this._width = value; },
    get width() { return this._width; },
    height: 0,
    getContext() { return paperContext; },
  };
  const canvas = { width: 400, height: 300, getContext() { return screenContext; } };
  globalThis.document = { createElement() { return paperCanvas; } };
  try {
    const renderer = new ArenaRenderer(canvas, { mapW: 240, mapH: 160 });
    const snapshot = { foods: [], pickups: [], npcs: [], players: [], airdrop: null };
    const camera = { zoom: 0.4, applyTransform(ctx) { ctx.scale(this.zoom, this.zoom); } };
    renderer.render(snapshot, camera, 240, 160);

    camera.zoom = 1.4;
    renderer.render({ ...snapshot, players: [{ name: "Player", color: "#E76F51", cells: [
      { id: 1, x: 80, y: 80, effectiveRadius: 20 },
      { id: 2, x: 110, y: 80, effectiveRadius: 16 },
    ] }] }, camera, 240, 160);
    assert.equal(paperBuilds, 1, "zoom and split cells do not rebuild the sheet");

    paperCanvas.width = 0;
    renderer.render(snapshot, camera, 240, 160);
    assert.equal(paperBuilds, 3, "an invalidated sheet is rebuilt");
    failCache = true;
    renderer.render(snapshot, camera, 240, 160);
    assert.equal(drawCalls, 4);
    assert.equal(screenLabels.filter((text) => text === "Tết 2027").length, 4);
    assert.equal(screenStrokes.filter(({ color }) => color === RULE_COLOR).length, 4);
    assert.equal(screenStrokes.filter(({ color }) => color === "#783038").length, 4);
    assert.ok(screenStrokes.filter(({ color }) => color === RULE_COLOR)
      .every(({ width, alpha }) => width >= 1.5 && alpha === 1));
    assert.ok(paperLines.length > 0 && screenLines.length > 0);
    assert.ok([...paperLines, ...screenLines].every(([from, to]) => from[1] === to[1]));
    assert.equal(paperContext.depth, 0);
    assert.equal(screenContext.depth, 0);
  } finally {
    globalThis.document = originalDocument;
  }
});
