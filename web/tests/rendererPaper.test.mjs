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
    setTransform() {}, translate() {}, scale() {}, rotate() {}, setLineDash() {},
    arc() {}, fill() {}, bezierCurveTo() {}, quadraticCurveTo() {}, closePath() {},
    moveTo(x, y) { this.start = [x, y]; },
    lineTo(x, y) {
      if (this.strokeStyle === RULE_COLOR || this.strokeStyle === "rgba(114,139,164,0.36)") {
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

test("player sketch shows Skip ghosting, Star flight and landing, and Reverse vortex cues", () => {
  const strokes = [];
  const ctx = mockContext(strokes, [], []);
  const labelAlphas = [];
  ctx.fillText = () => labelAlphas.push(ctx.globalAlpha);
  const renderer = Object.create(ArenaRenderer.prototype);
  renderer.ctx = ctx;
  renderer.isVisible = () => true;
  renderer.drawAsset = () => false;
  renderer.drawCellSketch = () => {};
  const player = { name: "Lan", color: "#D94A43", cells: [
    { id: 1, x: 100, y: 100, mass: 100, effectiveRadius: 22, vx: 900, vy: 0 },
  ], activeEffects: {}, starFlying: false, starLandedAtMs: -1000 };

  renderer.drawPlayer({ ...player, activeEffects: { skip: { expiresAtMs: 5000, durationMs: 10000 } } }, 0, 1, 1000);
  assert.equal(labelAlphas.pop(), 0.38);
  renderer.drawPlayer({ ...player, starFlying: true }, 0, 1, 1000);
  assert.ok(strokes.some((stroke) => stroke.color === "#F5C24F"));
  renderer.drawPlayer({ ...player, starLandedAtMs: 900 }, 0, 1, 1000);
  assert.ok(strokes.some((stroke) => stroke.color === "#D09A25"));
  renderer.drawPlayer({ ...player, activeEffects: { vortex: { expiresAtMs: 1500, durationMs: 1500 } } }, 0, 1, 1000);
  assert.ok(strokes.some((stroke) => stroke.color === "#8762A8"));
  assert.equal(ctx.depth, 0);
});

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
  screenContext.drawImage = (source) => {
    if (source !== paperCanvas) return;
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
  let createdPaper = false;
  globalThis.document = { createElement() {
    if (!createdPaper) {
      createdPaper = true;
      return paperCanvas;
    }
    return { width: 0, height: 0,
      getContext() { return mockContext([], [], []); } };
  } };
  try {
    const renderer = new ArenaRenderer(canvas, { mapW: 240, mapH: 160 });
    const snapshot = { foods: [], pickups: [], npcs: [], players: [], airdrop: null };
  const camera = { x: 120, y: 80, zoom: 0.4,
    applyTransform(ctx) { ctx.scale(this.zoom, this.zoom); } };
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
    assert.equal(screenLabels.filter((text) => text === "00:00").length, 4);
    assert.ok(!screenLabels.includes("Tết 2027"));
    assert.equal(screenStrokes.filter(({ color }) => color === RULE_COLOR).length, 1,
      "world ruling is traced only when the cached paper cannot be blitted");
    assert.equal(screenStrokes.filter(({ color }) => color === "#783038").length, 4);
    assert.ok(screenStrokes.filter(({ color }) => color === RULE_COLOR)
      .every(({ width, alpha }) => width >= 1.5 && alpha === 1));
    assert.ok(paperLines.length > 0 && screenLines.length > 0);
    assert.ok([...paperLines, ...screenLines].every(([from, to]) => from[1] === to[1]),
      "both paper layers draw horizontal ruling only");
    assert.equal(paperContext.depth, 0);
    assert.equal(screenContext.depth, 0);
  } finally {
    globalThis.document = originalDocument;
  }
});

test("airdrop cue orbits the player's group and switches to a timer when the zone enters view", () => {
  const originalDocument = globalThis.document;
  const strokes = [];
  const labels = [];
  const translations = [];
  const screenContext = mockContext(strokes, labels, []);
  screenContext.drawImage = () => {};
  screenContext.translate = (x, y) => translations.push([x, y]);
  const canvas = { width: 400, height: 300, clientWidth: 400,
    getContext() { return screenContext; } };
  globalThis.document = { createElement() {
    return { width: 0, height: 0, getContext() { return mockContext([], [], []); } };
  } };
  try {
    const renderer = new ArenaRenderer(canvas, { mapW: 1200, mapH: 800 });
    renderer.drawPlayer = () => {};
    const snapshot = { phase: "playing", timeLeft: 120, countdownLeft: 0,
      foods: [], pickups: [], npcs: [], players: [{ sessionId: "p1", cells: [
        { id: 1, x: 130, y: 100, mass: 100, effectiveRadius: 24 },
      ] }],
      airdrop: { x: 1100, y: 100, radius: 90 * Math.sqrt(10), timeLeft: 8 } };
    const camera = { x: 100, y: 100, zoom: 1, applyTransform() {} };
    renderer.render(snapshot, camera, 1200, 800, undefined, "p1");
    assert.ok(strokes.some((stroke) => stroke.color === "#E3B128"));
    assert.ok(!labels.includes("8s"));
    assert.deepEqual(translations.at(-1), [280, 150], "cue stays just outside the player's radius");
    strokes.length = 0;
    translations.length = 0;
    snapshot.players[0].cells.push({ id: 2, x: 170, y: 100, mass: 100, effectiveRadius: 20 });
    renderer.render(snapshot, camera, 1200, 800, undefined, "p1");
    assert.deepEqual(translations.at(-1), [316, 150], "cue follows the outside of the cell group");
    strokes.length = 0;
    translations.length = 0;
    snapshot.airdrop.x = 500; // The zone intersects the view while its center is outside it.
    renderer.render(snapshot, camera, 1200, 800, undefined, "p1");
    assert.ok(labels.includes("8s"));
    assert.ok(!strokes.some((stroke) => stroke.color === "#E3B128"));
    strokes.length = 0;
    translations.length = 0;
    snapshot.airdrop.x = 1100;
    renderer.render(snapshot, camera, 1200, 800);
    assert.deepEqual(translations.at(-1), [362, 150], "TV keeps its viewport edge cue");
  } finally {
    globalThis.document = originalDocument;
  }
});

test("Shell spin and velocity trails continue after a wall reverses its velocity", () => {
  const originalDocument = globalThis.document;
  const originalNow = Date.now;
  const screenContext = mockContext([], [], []);
  screenContext.drawImage = () => {};
  const angles = [];
  const trails = [];
  screenContext.rotate = (angle) => angles.push(angle);
  screenContext.lineTo = (x, y) => {
    if (screenContext.strokeStyle === "#4B6669") trails.push([x, y]);
  };
  const canvas = { width: 400, height: 300, getContext() { return screenContext; } };
  globalThis.document = { createElement() {
    return { width: 0, height: 0, getContext() { return mockContext([], [], []); } };
  } };
  try {
    const renderer = new ArenaRenderer(canvas, { mapW: 1200, mapH: 800 });
    const shell = { id: 19, kind: "koopa_shell", x: 100, y: 100, vx: 2200, vy: 0,
      state: "active", event: null, eventAtMs: 0 };
    Date.now = () => 1000;
    renderer.drawNpc(shell, false);
    const firstAngle = angles.at(-1);
    assert.equal(trails.length, 3);
    trails.length = 0;
    shell.vx = -2200;
    Date.now = () => 1050;
    renderer.drawNpc(shell, false);
    const bouncedAngle = angles.at(-1);
    assert.ok(bouncedAngle > firstAngle);
    assert.equal(trails.length, 3);
    trails.length = 0;
    shell.vx = 0;
    Date.now = () => 1100;
    renderer.drawNpc(shell, false);
    assert.equal(angles.at(-1), bouncedAngle);
    assert.equal(trails.length, 0);
  } finally {
    Date.now = originalNow;
    globalThis.document = originalDocument;
  }
});

test("Chomper and Ghost stamps use live owner colors after reconnect", () => {
  const originalDocument = globalThis.document;
  const originalPath2D = globalThis.Path2D;
  const fills = [];
  const outlines = [];
  const screenContext = mockContext([], [], []);
  screenContext.drawImage = () => {};
  const canvas = { width: 400, height: 300, getContext() { return screenContext; } };
  globalThis.Path2D = class { constructor(path) { this.path = path; } };
  globalThis.document = { createElement() {
    const context = mockContext([], [], []);
    context.fill = (path) => {
      if (path instanceof globalThis.Path2D) fills.push(context.fillStyle);
    };
    context.stroke = (path) => {
      if (path instanceof globalThis.Path2D) outlines.push(context.strokeStyle);
    };
    return { width: 0, height: 0, getContext() { return context; } };
  } };
  try {
    const renderer = new ArenaRenderer(canvas, { mapW: 1200, mapH: 800 });
    fills.length = 0;
    const snapshot = { phase: "playing", timeLeft: 60, countdownLeft: 0,
      foods: [], pickups: [], airdrop: null,
      npcs: [
        { id: 1, x: 100, y: 100, kind: "ghost", ownerId: "owner-a" },
        { id: 2, x: 150, y: 100, kind: "pacman", ownerId: "owner-b" },
      ],
      players: [
        { sessionId: "owner-a", color: "#E76F51", isConnected: false, cells: [] },
        { sessionId: "owner-b", color: "#E9C46A", isConnected: true, cells: [] },
      ],
    };
    const camera = { x: 125, y: 100, zoom: 1, applyTransform() {} };
    renderer.render(snapshot, camera, 1200, 800);
    assert.deepEqual(fills, ["#E76F51", "#E9C46A"]);
    assert.ok(outlines.length >= 2 && outlines.every((color) => color === "#263143"));

    snapshot.players[0] = { ...snapshot.players[0], color: "#2A9D8F", isConnected: true };
    renderer.render(snapshot, camera, 1200, 800);
    assert.deepEqual(fills, ["#E76F51", "#E9C46A", "#2A9D8F"],
      "reconnect uses the current palette color and rebuilds only the changed stamp");
  } finally {
    globalThis.Path2D = originalPath2D;
    globalThis.document = originalDocument;
  }
});

test("goat, year, and countdown share world coordinates and stay beneath food", () => {
  const originalDocument = globalThis.document;
  const events = [];
  const screenContext = mockContext([], [], []);
  screenContext.stroke = () => {
    if (screenContext.strokeStyle === RULE_COLOR) events.push({ kind: "ruling" });
  };
  const paperCanvas = { width: 0, height: 0,
    getContext() { return mockContext([], [], []); } };
  let centerBuilds = 0;
  const centerCanvas = {
    set width(value) { centerBuilds += 1; this._width = value; },
    get width() { return this._width; },
    height: 0,
    getContext() { return mockContext([], [], []); },
  };
  const canvas = { width: 600, height: 400, getContext() { return screenContext; } };
  screenContext.drawImage = (source, ...bounds) => {
    events.push({ kind: source === centerCanvas ? "center" : source === paperCanvas ? "paper" : "food", bounds });
  };
  screenContext.fillText = (value, x, y) => events.push({ kind: "text", value, x, y });
  let canvasesCreated = 0;
  globalThis.document = { createElement() {
    canvasesCreated += 1;
    if (canvasesCreated === 1) return paperCanvas;
    if (canvasesCreated === 2) return centerCanvas;
    return { width: 0, height: 0, getContext() { return mockContext([], [], []); } };
  } };
  try {
    const renderer = new ArenaRenderer(canvas, { mapW: 1200, mapH: 800 });
    const snapshot = { timeLeft: 125.2, foods: [
      { id: 1, x: 600, y: 400, mass: 4, color: "#E76F51", tier: "small" },
    ], pickups: [], npcs: [], players: [], airdrop: null };
    const tvCamera = { x: 600, y: 400, zoom: 0.3, applyTransform() {} };
    const playerCamera = { x: 500, y: 400, zoom: 1, applyTransform() {} };
    renderer.render(snapshot, tvCamera, 1200, 800, undefined, null, true);
    const first = events.splice(0);
    snapshot.timeLeft = 124.1;
    renderer.render(snapshot, playerCamera, 1200, 800, undefined, "self");
    const second = events.splice(0);

    assert.equal(centerBuilds, 1, "the static art is rasterized once");
    assert.deepEqual(first.find((event) => event.kind === "center")?.bounds,
      [210, 125, 780, 465], "the goat moves up while the year remains in place");
    assert.deepEqual(first.find((event) => event.kind === "center")?.bounds,
      second.find((event) => event.kind === "center")?.bounds);
    assert.deepEqual(first.find((event) => event.value === "02:06"),
      { kind: "text", value: "02:06", x: 600, y: 630 });
    assert.deepEqual(second.find((event) => event.value === "02:05"),
      { kind: "text", value: "02:05", x: 600, y: 630 });
    for (const pass of [first, second]) {
      const ruling = pass.findIndex((event) => event.kind === "paper");
      const art = pass.findIndex((event) => event.kind === "center");
      const timer = pass.findIndex((event) => event.kind === "text");
      const food = pass.findIndex((event) => event.kind === "food");
      assert.ok(ruling >= 0 && ruling < art && art < timer && timer < food,
        "the center decoration follows ruling and precedes entities");
    }
    assert.ok(first.some((event) => event.kind === "ruling"), "TV keeps crisp world ruling");
    assert.ok(!second.some((event) => event.kind === "ruling"), "phone reuses cached ruling");
  } finally {
    globalThis.document = originalDocument;
  }
});

test("center timer uses dramatic seconds in countdown and the final minute", () => {
  const originalDocument = globalThis.document;
  const screenContext = mockContext([], [], []);
  const labels = [];
  const transforms = [];
  screenContext.drawImage = () => {};
  screenContext.fillText = (value) => labels.push([value, screenContext.fillStyle]);
  screenContext.translate = (x, y) => transforms.push(["translate", x, y]);
  screenContext.scale = (x, y) => transforms.push(["scale", x, y]);
  globalThis.document = { createElement() {
    return { width: 0, height: 0, getContext() { return mockContext([], [], []); } };
  } };
  try {
    const renderer = new ArenaRenderer({ width: 600, height: 400,
      getContext() { return screenContext; } }, { mapW: 1200, mapH: 800 });
    const camera = { x: 600, y: 400, zoom: 0.3, applyTransform() {} };
    const state = { phase: "countdown", countdownLeft: 10, timeLeft: 61,
      foods: [], pickups: [], npcs: [], players: [], airdrop: null };
    const draw = (overrides) => {
      labels.length = 0;
      transforms.length = 0;
      renderer.render({ ...state, ...overrides }, camera, 1200, 800);
      return labels[0];
    };
    assert.equal(draw({})[0], "10");
    const finalPrestart = draw({ countdownLeft: 3 });
    assert.equal(finalPrestart[0], "3");
    assert.match(finalPrestart[1], /154,39,39/);
    assert.ok(transforms.some(([kind, x, y]) => kind === "translate" && x === 600 && y === 630));
    assert.ok(transforms.some(([kind, x]) => kind === "scale" && x > 1.3));
    assert.equal(draw({ phase: "playing", timeLeft: 61 })[0], "01:01");
    assert.equal(draw({ phase: "playing", timeLeft: 60 })[0], "60");
    assert.equal(draw({ phase: "playing", timeLeft: 1 })[0], "1");
  } finally {
    globalThis.document = originalDocument;
  }
});

test("the bundled goat icon replaces the sketch without its baked checkerboard", () => {
  const originalDocument = globalThis.document;
  const originalImage = globalThis.Image;
  const centerDraws = [];
  let iconUrl;
  let maskedPixels;
  let centerBuilds = 0;
  let createdCount = 0;
  const centerContext = mockContext([], [], []);
  centerContext.drawImage = (source, ...bounds) => centerDraws.push({ source, bounds });
  const centerCanvas = {
    set width(value) { centerBuilds += 1; this._width = value; },
    get width() { return this._width; },
    height: 0,
    getContext() { return centerContext; },
  };
  globalThis.document = { createElement() {
    createdCount += 1;
    if (createdCount === 2) return centerCanvas;
    const context = mockContext([], [], []);
    context.drawImage = () => {};
    context.getImageData = () => ({ data: new Uint8ClampedArray([
      220, 220, 220, 255, 10, 10, 32, 255,
    ]) });
    context.putImageData = (pixels) => { maskedPixels = pixels.data; };
    return { width: 0, height: 0, getContext() { return context; } };
  } };
  globalThis.Image = class {
    naturalWidth = 2;
    naturalHeight = 1;
    set src(value) { iconUrl = value; this.onload(); }
  };
  try {
    new ArenaRenderer({ width: 400, height: 300,
      getContext() { return mockContext([], [], []); } }, { mapW: 1200, mapH: 800 });
    assert.equal(iconUrl, "/tet-goat.png");
    assert.equal(centerBuilds, 2, "the loaded icon refreshes only the center art");
    assert.equal(centerCanvas.width, 780);
    assert.equal(centerCanvas.height, 465);
    assert.equal(maskedPixels[3], 0, "the light checkerboard becomes transparent");
    assert.equal(maskedPixels[7], 255, "the dark goat remains opaque");
    assert.deepEqual(centerDraws.at(-1).bounds, [185, 140, 440, 525, 225, -5, 330, 300]);
  } finally {
    globalThis.document = originalDocument;
    globalThis.Image = originalImage;
  }
});

test("visible entities reuse offscreen sketches and offscreen entities are culled", () => {
  const originalDocument = globalThis.document;
  const screenContext = mockContext([], [], []);
  let paperBlits = 0;
  let spriteBlits = 0;
  let spriteBuilds = 0;
  const paperCanvas = { width: 0, height: 0,
    getContext() { return mockContext([], [], []); } };
  const canvas = { width: 200, height: 200, getContext() { return screenContext; } };
  screenContext.drawImage = (source) => {
    if (source === paperCanvas) paperBlits += 1;
    else spriteBlits += 1;
  };
  globalThis.document = { createElement() {
    if (!paperCanvas.created) {
      paperCanvas.created = true;
      return paperCanvas;
    }
    spriteBuilds += 1;
    return { width: 0, height: 0, getContext() { return mockContext([], [], []); } };
  } };
  try {
    const renderer = new ArenaRenderer(canvas, { mapW: 1200, mapH: 800 });
    const bakedFoodSprites = spriteBuilds;
    assert.equal(bakedFoodSprites, 25, "the center art and food palette are baked once");
    const snapshot = {
      foods: [
        { id: 1, x: 100, y: 100, mass: 5, color: "#E76F51" },
        { id: 2, x: 900, y: 700, mass: 5, color: "#E76F51" },
      ],
      pickups: [
        { id: 3, x: 110, y: 100, mass: 20, kind: "powerup", variant: "magnet" },
        { id: 4, x: 900, y: 700, mass: 20, kind: "powerup", variant: "magnet" },
      ],
      npcs: [
        { id: 5, x: 120, y: 100, kind: "ghost" },
        { id: 6, x: 900, y: 700, kind: "ghost" },
      ],
      players: [{ name: "Player", color: "#E76F51", cells: [
        { id: 7, x: 100, y: 110, effectiveRadius: 20 },
        { id: 8, x: 900, y: 700, effectiveRadius: 20 },
      ] }],
      airdrop: null,
    };
    const camera = { x: 100, y: 100, zoom: 1, applyTransform() {} };
    renderer.render(snapshot, camera, 1200, 800);
    assert.equal(spriteBuilds, bakedFoodSprites + 3);
    assert.equal(spriteBlits, 5);
    snapshot.foods[0].id = 1001;
    snapshot.players[0].cells[0].id = 11; // Same one-of-four seed variant as ID 7.
    snapshot.players[0].cells[0].effectiveRadius = 24; // Same 10px radius bucket.
    renderer.render(snapshot, camera, 1200, 800);
    assert.equal(spriteBuilds, bakedFoodSprites + 3,
      "replacement food and a growing split cell reuse their sketches");
    assert.equal(spriteBlits, 10);
    assert.equal(paperBlits, 2);
  } finally {
    globalThis.document = originalDocument;
  }
});

test("moving cells cycle four cached frames while idle cells hold their frame", () => {
  const originalDocument = globalThis.document;
  const originalNow = Date.now;
  const screenContext = mockContext([], [], []);
  const blits = [];
  const paperCanvas = { width: 0, height: 0,
    getContext() { return mockContext([], [], []); } };
  const canvas = { width: 300, height: 220, getContext() { return screenContext; } };
  screenContext.drawImage = (source) => {
    if (source !== paperCanvas) blits.push(source);
  };
  globalThis.document = { createElement() {
    if (!paperCanvas.created) {
      paperCanvas.created = true;
      return paperCanvas;
    }
    return { width: 0, height: 0, getContext() { return mockContext([], [], []); } };
  } };
  try {
    const renderer = new ArenaRenderer(canvas, { mapW: 1200, mapH: 800 });
    const cell = { id: 1, x: 100, y: 100, effectiveRadius: 20 };
    const snapshot = { foods: [], pickups: [], npcs: [], airdrop: null,
      players: [{ name: "Player", color: "#E76F51", cells: [cell] }] };
    const camera = { x: 100, y: 100, zoom: 1, applyTransform() {} };
    const renderAt = (time) => {
      Date.now = () => time;
      renderer.render(snapshot, camera, 1200, 800);
      return blits.at(-1);
    };

    const first = renderAt(0);
    assert.strictEqual(renderAt(140), first, "an idle cell holds its current frame");
    cell.x += 0.2;
    assert.strictEqual(renderAt(140), first, "subthreshold displacement does not advance the frame");
    cell.x += 0.2;
    const second = renderAt(140);
    cell.x += 1;
    const third = renderAt(280);
    cell.x += 1;
    const fourth = renderAt(420);
    assert.equal(new Set([first, second, third, fourth]).size, 4);
    cell.x += 1;
    assert.strictEqual(renderAt(560), first, "the four-frame loop reuses its first bitmap");
    assert.equal(renderer.shapeCache.size, 4);

    cell.effectiveRadius = 50;
    cell.x += 1;
    const medium = renderAt(700);
    assert.notStrictEqual(medium, second, "a new radius bucket has its own cached frame");
    assert.equal(renderer.shapeCache.size, 5);
    for (const radius of [20, 50, 90]) {
      assert.equal(renderer.sketchOptions(radius, "", "", 1, "cell").fillStyle, "cross-hatch");
    }
  } finally {
    Date.now = originalNow;
    globalThis.document = originalDocument;
  }
});

test("player view softens only food above the largest cell's threshold", () => {
  const originalDocument = globalThis.document;
  const screenContext = mockContext([], [], []);
  const blits = [];
  const paperCanvas = { width: 0, height: 0,
    getContext() { return mockContext([], [], []); } };
  let centerCanvas;
  const canvas = { width: 300, height: 220, getContext() { return screenContext; } };
  screenContext.drawImage = (source) => {
    if (source !== paperCanvas && source !== centerCanvas) blits.push(screenContext.globalAlpha);
  };
  let canvasesCreated = 0;
  globalThis.document = { createElement() {
    canvasesCreated += 1;
    if (canvasesCreated === 1) return paperCanvas;
    const created = { width: 0, height: 0,
      getContext() { return mockContext([], [], []); } };
    if (canvasesCreated === 2) centerCanvas = created;
    return created;
  } };
  try {
    const renderer = new ArenaRenderer(canvas, { mapW: 1200, mapH: 800 });
    const snapshot = {
      foods: [
        { id: 1, x: 100, y: 100, mass: 4, color: "#E76F51", tier: "small", minCellMass: 0 },
        { id: 2, x: 120, y: 100, mass: 16, color: "#E76F51", tier: "medium", minCellMass: 140 },
        { id: 3, x: 140, y: 100, mass: 36, color: "#E76F51", tier: "large", minCellMass: 260 },
      ],
      pickups: [], npcs: [], airdrop: null,
      players: [{ sessionId: "self", name: "Player", color: "#E76F51", cells: [
        { id: 4, x: 100, y: 110, mass: 100, effectiveRadius: 22 },
      ] }],
    };
    const camera = { x: 120, y: 100, zoom: 1, applyTransform() {} };
    renderer.render(snapshot, camera, 1200, 800, undefined, "self");
    assert.deepEqual(blits.slice(0, 3), [1, 0.24, 0.24]);
    blits.length = 0;
    renderer.render(snapshot, camera, 1200, 800);
    assert.deepEqual(blits.slice(0, 3), [1, 1, 1], "TV shows every tier clearly");
    snapshot.players[0].cells[0].mass = 300;
    blits.length = 0;
    renderer.render(snapshot, camera, 1200, 800, undefined, "self");
    assert.deepEqual(blits.slice(0, 3), [1, 1, 1], "large players still see small food clearly");
  } finally {
    globalThis.document = originalDocument;
  }
});
