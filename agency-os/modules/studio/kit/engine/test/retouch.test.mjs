import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

// The retouch tool is Swift on macOS's AppKit and Core Graphics, so it builds only on a Mac with swiftc; elsewhere
// these tests are skipped. A Linux runner may carry swiftc (GitHub's Ubuntu images do), but not AppKit.
const hasSwift = process.platform === 'darwin' && spawnSync('swiftc', ['--version']).status === 0;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retouch-'));
const tool = path.join(dir, 'retouch');
if (hasSwift)
  execFileSync('swiftc', [
    '-O',
    fileURLToPath(new URL('../tools/retouch.swift', import.meta.url)),
    '-o',
    tool,
  ]);

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4),
    sum = Buffer.alloc(4),
    td = Buffer.concat([Buffer.from(type), data]);
  len.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, sum]);
};
function writePng(file, w, h, px) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  fs.writeFileSync(
    file,
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', zlib.deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}
function readPng(file) {
  const b = fs.readFileSync(file);
  let o = 8,
    w,
    h,
    idat = [];
  while (o < b.length) {
    const n = b.readUInt32BE(o),
      t = b.toString('ascii', o + 4, o + 8),
      d = b.subarray(o + 8, o + 8 + n);
    if (t === 'IHDR') {
      w = d.readUInt32BE(0);
      h = d.readUInt32BE(4);
      assert.equal(d[9], 6, 'RGBA');
    }
    if (t === 'IDAT') idat.push(d);
    o += n + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)),
    px = Buffer.alloc(w * h * 4),
    s = w * 4;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (s + 1)];
    for (let x = 0; x < s; x++) {
      const v = raw[y * (s + 1) + 1 + x],
        a = x >= 4 ? px[y * s + x - 4] : 0,
        u = y ? px[(y - 1) * s + x] : 0,
        c = x >= 4 && y ? px[(y - 1) * s + x - 4] : 0;
      const p = a + u - c,
        pa = Math.abs(p - a),
        pb = Math.abs(p - u),
        pc = Math.abs(p - c);
      const pred = [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f];
      px[y * s + x] = (v + pred) & 255;
    }
  }
  return { w, h, px };
}

// 600 x 600 of skin with real-looking grain and creases, and a glossy nail at 200-400 (sheet 400-800)
const W = 600;
function hand() {
  const px = Buffer.alloc(W * W * 4);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  for (let y = 0; y < W; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4,
        crease = Math.sin(y / 3) * 4 + Math.sin((x + y) / 7) * 3,
        nail = x >= 200 && x < 400 && y >= 200 && y < 400,
        gloss = nail && Math.hypot(x - 300, y - 260) < 25 ? 40 : 0,
        g = rnd() * 10;
      const [r, gr, b] = nail ? [200 + gloss, 120 + gloss, 160 + gloss] : [214, 160, 135];
      px[i] = Math.min(255, r + (nail ? 0 : crease + g));
      px[i + 1] = Math.min(255, gr + (nail ? 0 : crease + g));
      px[i + 2] = Math.min(255, b + (nail ? 0 : crease + g));
      px[i + 3] = 255;
    }
  const file = path.join(dir, 'hand.png');
  writePng(file, W, W, px);
  return { file, px };
}
const run = (spec, out) => {
  const s = path.join(dir, 'spec.json');
  fs.writeFileSync(s, JSON.stringify(spec));
  return spawnSync(tool, [hand().file, s, out], { encoding: 'utf8' });
};
const nail = [
  [
    [400, 400],
    [800, 400],
    [800, 800],
    [400, 800],
  ],
];

test('retouch refuses a spec that does not list the nails', { skip: !hasSwift }, () => {
  const out = path.join(dir, 'none.png'),
    r = run({ keep: 0.6 }, out);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /list every nail/);
  assert.equal(fs.existsSync(out), false);
});

test('retouch leaves a listed nail, gloss and all, pixel for pixel', { skip: !hasSwift }, () => {
  const out = path.join(dir, 'nail.png'),
    r = run({ keep: 0.6, nails: nail }, out);
  assert.ok([0, 3].includes(r.status), r.stdout); // written either way; 3 only judges the skin
  const after = readPng(out).px,
    before = hand().px;
  // inside the nail, clear of the soft edge the tool blends over
  for (let y = 215; y < 385; y++)
    for (let x = 215; x < 385; x++)
      for (let q = 0; q < 3; q++) {
        const i = (y * W + x) * 4 + q;
        assert.equal(after[i], before[i], `nail pixel ${x},${y} changed`);
      }
});

test('retouch keeps the skin lines, and calls a waxy result a failure', { skip: !hasSwift }, () => {
  // the measure was set on a real hand (hand-lilac): the old tool kept 0.80 of its lines and looked waxy, this one 0.96
  const r = run({ keep: 1, nails: nail }, path.join(dir, 'skin.png'));
  const kept = Number(r.stdout.match(/lines kept ([\d.]+)/)[1]);
  assert.ok(kept >= 0.9, `lines kept ${kept}`);
  assert.equal(r.status, 0);
  // smoothing that removes nearly everything (keep 0) on a heavily marked skin must be called out
  const w = run(
    {
      keep: 0,
      nails: nail,
      spots: [...Array(40)].map((_, i) => [60 + (i % 8) * 140, 60 + Math.floor(i / 8) * 240, 70]),
    },
    path.join(dir, 'wax.png'),
  );
  const waxy = Number(w.stdout.match(/lines kept ([\d.]+)/)[1]);
  assert.ok(waxy < 0.9, `lines kept ${waxy}`);
  assert.equal(w.status, 3);
  assert.match(w.stdout, /WAXY/);
});
