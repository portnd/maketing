import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RATE, envelopes, tempo, start, read } from '../beat.mjs';
// a drum machine: a kick on every beat (louder on the bar), silent-ish for the first part, full after `lift`
const drums = (bpm, first, secs, lift = 0) => {
  const x = new Float32Array(secs * RATE),
    bt = 60 / bpm;
  for (let i = 0, t = first; t < secs - 0.3; i++, t = first + i * bt) {
    const g = (i % 4 ? 0.5 : 0.9) * (t >= lift - 0.01 ? 1 : 0.1),
      o = Math.round(t * RATE);
    for (let j = 0; j < 0.15 * RATE; j++)
      x[o + j] += g * Math.exp((-j / RATE) * 25) * Math.sin((2 * Math.PI * 70 * j) / RATE);
  }
  return x;
};
for (const [bpm, first] of [
  [96, 0.31],
  [120, 0.2],
  [128.5, 0.07],
])
  test(`finds ${bpm} bpm and where the beat falls`, () => {
    const t = tempo(envelopes(drums(bpm, first, 60)));
    assert.ok(Math.abs(60 / t.bt - bpm) < 0.15, `${60 / t.bt}`);
    const off = (t.phase - first) / t.bt;
    assert.ok(Math.abs(off - Math.round(off)) < 0.08, `${off}`);
  });
test('starts on a bar, where the song lifts', () => {
  const env = envelopes(drums(120, 0.5, 60, 24.5)),
    s = start(env, tempo(env), 32);
  assert.ok(Math.abs(s - 24.5) < 0.05, `${s}`);
});
test('a song shorter than the clip gives no start', () => {
  const env = envelopes(drums(120, 0.2, 10));
  assert.equal(start(env, tempo(env), 64), undefined);
});
test('reads only the WAV it is made for, and refuses what would give a wrong tempo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beat-')),
    wav = (rate, channels) => {
      const b = Buffer.alloc(44 + 8);
      b.write('RIFF', 0, 'latin1');
      b.write('WAVE', 8, 'latin1');
      b.writeUInt16LE(channels, 22);
      b.writeUInt32LE(rate, 24);
      b.writeUInt16LE(16, 34);
      b.write('data', 36, 'latin1');
      b.writeInt16LE(16384, 44);
      return b;
    };
  fs.writeFileSync(path.join(dir, 'ok.wav'), wav(RATE, 1));
  fs.writeFileSync(path.join(dir, 'stereo.wav'), wav(44100, 2));
  fs.writeFileSync(path.join(dir, 'song.mp3'), Buffer.from('ID3\u0004 not a wav at all'));
  assert.equal(read(path.join(dir, 'ok.wav'))[0], 0.5);
  assert.throws(() => read(path.join(dir, 'stereo.wav')), /afconvert/);
  assert.throws(() => read(path.join(dir, 'song.mp3')), /not a WAV/);
  fs.rmSync(dir, { recursive: true });
});
