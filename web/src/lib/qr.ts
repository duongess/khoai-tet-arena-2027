/** A local QR Code Model 2 encoder for short LAN URLs (version 5, level L). */

const SIZE = 37;
const DATA_CODEWORDS = 108;
const ECC_CODEWORDS = 26;
const MAX_URL_BYTES = 106;

function multiply(a: number, b: number): number {
  let product = 0;
  for (let bit = 7; bit >= 0; bit -= 1) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((b >>> bit) & 1) * a;
  }
  return product;
}

function errorCorrection(data: number[]): number[] {
  const divisor = Array<number>(ECC_CODEWORDS).fill(0);
  divisor[ECC_CODEWORDS - 1] = 1;
  let root = 1;
  for (let i = 0; i < ECC_CODEWORDS; i += 1) {
    for (let j = 0; j < ECC_CODEWORDS; j += 1) {
      divisor[j] = multiply(divisor[j], root);
      if (j + 1 < ECC_CODEWORDS) divisor[j] ^= divisor[j + 1];
    }
    root = multiply(root, 2);
  }

  const remainder = Array<number>(ECC_CODEWORDS).fill(0);
  for (const codeword of data) {
    const factor = codeword ^ remainder.shift()!;
    remainder.push(0);
    for (let i = 0; i < ECC_CODEWORDS; i += 1) remainder[i] ^= multiply(divisor[i], factor);
  }
  return remainder;
}

function encodeUrl(url: string): number[] {
  const bytes = [...new TextEncoder().encode(url)];
  if (bytes.length > MAX_URL_BYTES) throw new Error("The join URL is too long for this QR code.");

  const bits: number[] = [];
  const append = (value: number, count: number) => {
    for (let i = count - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
  };
  append(0b0100, 4); // Byte mode.
  append(bytes.length, 8);
  for (const byte of bytes) append(byte, 8);
  append(0, Math.min(4, DATA_CODEWORDS * 8 - bits.length));
  while (bits.length % 8) bits.push(0);

  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    data.push(bits.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0));
  }
  let padIndex = 0;
  while (data.length < DATA_CODEWORDS) data.push(padIndex++ % 2 === 0 ? 0xec : 0x11);
  return [...data, ...errorCorrection(data)];
}

function formatBits(): number {
  const data = 0b01000; // Level L, mask 0.
  let remainder = data;
  for (let i = 0; i < 10; i += 1) {
    remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  }
  return ((data << 10) | remainder) ^ 0x5412;
}

/** Return dark modules in row-major order. The four-module quiet zone is drawn by the caller. */
export function qrMatrix(url: string): boolean[][] {
  const codewords = encodeUrl(url);
  const modules = Array.from({ length: SIZE }, () => Array<boolean>(SIZE).fill(false));
  const reserved = Array.from({ length: SIZE }, () => Array<boolean>(SIZE).fill(false));
  const setFunction = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    modules[y][x] = dark;
    reserved[y][x] = true;
  };
  const finder = (centerX: number, centerY: number) => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        setFunction(centerX + dx, centerY + dy, distance !== 2 && distance !== 4);
      }
    }
  };
  finder(3, 3);
  finder(SIZE - 4, 3);
  finder(3, SIZE - 4);
  for (let i = 8; i < SIZE - 8; i += 1) {
    setFunction(i, 6, i % 2 === 0);
    setFunction(6, i, i % 2 === 0);
  }
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      setFunction(30 + dx, 30 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }

  const drawFormat = (value: number) => {
    for (let i = 0; i <= 5; i += 1) setFunction(8, i, ((value >>> i) & 1) !== 0);
    setFunction(8, 7, ((value >>> 6) & 1) !== 0);
    setFunction(8, 8, ((value >>> 7) & 1) !== 0);
    setFunction(7, 8, ((value >>> 8) & 1) !== 0);
    for (let i = 9; i < 15; i += 1) setFunction(14 - i, 8, ((value >>> i) & 1) !== 0);
    for (let i = 0; i < 8; i += 1) setFunction(SIZE - 1 - i, 8, ((value >>> i) & 1) !== 0);
    for (let i = 8; i < 15; i += 1) setFunction(8, SIZE - 15 + i, ((value >>> i) & 1) !== 0);
    setFunction(8, SIZE - 8, true);
  };
  drawFormat(0); // Reserve format modules before placing data.

  let bitIndex = 0;
  for (let right = SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < SIZE; vertical += 1) {
      const y = ((right + 1) & 2) === 0 ? SIZE - 1 - vertical : vertical;
      for (let offset = 0; offset < 2; offset += 1) {
        const x = right - offset;
        if (reserved[y][x]) continue;
        const bit = bitIndex < codewords.length * 8
          ? (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1 : 0;
        modules[y][x] = Boolean(bit ^ (Number((x + y) % 2 === 0)));
        bitIndex += 1;
      }
    }
  }
  drawFormat(formatBits());
  return modules;
}
