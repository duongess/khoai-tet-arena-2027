import assert from "node:assert/strict";
import test from "node:test";

import { qrMatrix } from "../src/lib/qr.ts";

const readByte = (bits, offset) => bits.slice(offset, offset + 8).reduce((value, bit) => (value << 1) | bit, 0);

function multiply(a, b) {
  let product = 0;
  while (b) {
    if (b & 1) product ^= a;
    a <<= 1;
    if (a & 0x100) a ^= 0x11d;
    b >>= 1;
  }
  return product;
}

test("LAN QR carries a valid byte payload and Reed-Solomon codewords", () => {
  const url = "http://192.168.1.42:3000/";
  const modules = qrMatrix(url);
  assert.equal(modules.length, 37);
  assert.ok(modules.every((row) => row.length === 37));

  const reserved = new Set();
  const mark = (x, y) => reserved.add(`${x},${y}`);
  for (const [cx, cy] of [[3, 3], [33, 3], [3, 33]]) {
    for (let y = Math.max(0, cy - 4); y <= Math.min(36, cy + 4); y += 1) {
      for (let x = Math.max(0, cx - 4); x <= Math.min(36, cx + 4); x += 1) mark(x, y);
    }
  }
  for (let i = 8; i < 29; i += 1) { mark(i, 6); mark(6, i); }
  for (let y = 28; y <= 32; y += 1) for (let x = 28; x <= 32; x += 1) mark(x, y);
  for (let i = 0; i <= 5; i += 1) { mark(8, i); mark(i, 8); }
  mark(8, 7); mark(7, 8); mark(8, 8);
  for (let i = 29; i < 37; i += 1) mark(i, 8);
  for (let i = 29; i < 37; i += 1) mark(8, i);

  const formatCoordinates = [
    ...Array.from({ length: 6 }, (_, i) => [8, i]),
    [8, 7], [8, 8], [7, 8],
    ...Array.from({ length: 6 }, (_, i) => [5 - i, 8]),
  ];
  const format = formatCoordinates.reduce((value, [x, y], i) => value | (Number(modules[y][x]) << i), 0);
  assert.equal(format, 0x77c4); // QR level L, mask 0.

  const bits = [];
  for (let right = 36; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < 37; vertical += 1) {
      const y = ((right + 1) & 2) === 0 ? 36 - vertical : vertical;
      for (const x of [right, right - 1]) {
        if (!reserved.has(`${x},${y}`)) bits.push(Number(modules[y][x]) ^ Number((x + y) % 2 === 0));
      }
    }
  }
  assert.equal(bits.length, 1079);
  const codewords = Array.from({ length: 134 }, (_, i) => readByte(bits, i * 8));
  assert.equal(bits.slice(0, 4).join(""), "0100");
  const byteCount = bits.slice(4, 12).reduce((value, bit) => (value << 1) | bit, 0);
  const payload = Array.from({ length: byteCount }, (_, i) => readByte(bits, 12 + i * 8));
  assert.equal(new TextDecoder().decode(Uint8Array.from(payload)), url);

  let root = 1;
  for (let i = 0; i < 26; i += 1) {
    const syndrome = codewords.reduce((value, byte) => multiply(value, root) ^ byte, 0);
    assert.equal(syndrome, 0, `Reed-Solomon syndrome ${i}`);
    root = multiply(root, 2);
  }
});

test("LAN QR rejects URLs beyond its capacity", () => {
  assert.throws(() => qrMatrix("x".repeat(107)), /too long/);
});
