'use strict';

// Draws the app icon, a meteor on a dark tile, and writes assets/icon.ico. Safe to run again.
// Usage: node scripts/make-icon.js

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUTPUT = path.join(__dirname, '..', 'assets', 'icon.ico');
const SIZES = [16, 24, 32, 48, 64, 128, 256];
const SAMPLES = 4; // per pixel and axis, for smooth edges

const mix = (from, to, amount) => from.map((v, i) => v + (to[i] - v) * amount);

// Colour at a point of the unit square, as [r, g, b, a].
function colourAt(x, y) {
  const corner = 0.22;
  const dx = Math.max(corner - x, 0, x - (1 - corner));
  const dy = Math.max(corner - y, 0, y - (1 - corner));
  if (Math.hypot(dx, dy) > corner) return [0, 0, 0, 0];

  let colour = mix([49, 46, 129], [13, 17, 23], y);
  // Three trails running from the top right into the head at the lower left.
  const head = { x: 0.37, y: 0.63, r: 0.19 };
  const along = ((x - head.x) - (y - head.y)) / Math.SQRT2;
  const across = ((x - head.x) + (y - head.y)) / Math.SQRT2;
  for (const [offset, length, width] of [[0, 0.62, 0.17], [-0.15, 0.4, 0.05], [0.15, 0.46, 0.05]]) {
    const fade = 1 - along / length;
    if (along < 0 || fade <= 0 || Math.abs(across - offset) > width * fade) continue;
    colour = mix(colour, [96, 165, 250], Math.min(1, fade * 1.4));
  }
  const distance = Math.hypot(x - head.x, y - head.y);
  if (distance <= head.r) colour = mix([255, 255, 255], [251, 191, 36], distance / head.r);
  return [...colour, 255];
}

function pixels(size) {
  const rows = Buffer.alloc(size * (size * 4 + 1)); // each row starts with PNG filter type 0
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0, 0];
      for (let i = 0; i < SAMPLES * SAMPLES; i++) {
        const [r, g, b, a] = colourAt(
          (x + (i % SAMPLES + 0.5) / SAMPLES) / size, (y + (Math.floor(i / SAMPLES) + 0.5) / SAMPLES) / size);
        sum[0] += r * a; sum[1] += g * a; sum[2] += b * a; sum[3] += a;
      }
      const at = y * (size * 4 + 1) + 1 + x * 4;
      for (let c = 0; c < 3; c++) rows[at + c] = sum[3] ? Math.round(sum[c] / sum[3]) : 0;
      rows[at + 3] = Math.round(sum[3] / (SAMPLES * SAMPLES));
    }
  }
  return rows;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
}

function png(size) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8); // 8 bits per channel, RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(pixels(size))), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// An .ico file is a directory of images; Windows reads PNG images inside it.
function ico(sizes) {
  const images = sizes.map(png);
  const directory = Buffer.alloc(6 + 16 * sizes.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  let offset = directory.length;
  sizes.forEach((size, i) => {
    const at = 6 + 16 * i;
    directory.set([size % 256, size % 256], at); // 0 means 256
    directory.writeUInt16LE(1, at + 4);
    directory.writeUInt16LE(32, at + 6);
    directory.writeUInt32LE(images[i].length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += images[i].length;
  });
  return Buffer.concat([directory, ...images]);
}

fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
fs.writeFileSync(OUTPUT, ico(SIZES));