import test from 'node:test';
import assert from 'node:assert/strict';
import { RATE, envelopes, tempo, start } from '../beat.mjs';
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
