// node engine/beat.mjs song.mp3|song.wav [beats]   Finds the tempo and the best place to start. Any other file than
// a WAV of 22050 Hz, mono, 16 bit is converted first with the Mac's own afconvert.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
export const RATE = 22050,
  HOP = 128;
const FR = RATE / HOP;
// onset strength: how much louder each moment is than the one before, in the bass and overall
export function envelopes(x) {
  const n = Math.floor(x.length / HOP),
    low = new Float64Array(n),
    all = new Float64Array(n),
    k = 1 - Math.exp((-2 * Math.PI * 140) / RATE);
  let a = 0,
    b = 0;
  for (let i = 0; i < n; i++) {
    let l = 0,
      e = 0;
    for (let j = 0; j < HOP; j++) {
      const v = x[i * HOP + j];
      a += k * (v - a);
      b += k * (a - b);
      l += b * b;
      e += v * v;
    }
    low[i] = Math.sqrt(l / HOP);
    all[i] = Math.sqrt(e / HOP);
  }
  const flux = (s) => {
    const o = new Float64Array(n);
    for (let i = 4; i < n; i++)
      o[i] = Math.max(0, Math.log(1e-3 + s[i]) - Math.log(1e-3 + s[i - 4]));
    return o;
  };
  return { low: flux(low), all: flux(all), level: all };
}
const at = (s, t) => {
  const i = Math.round(t * FR);
  let m = 0;
  for (let j = i - 2; j <= i + 2; j++) m = Math.max(m, s[j] || 0);
  return m;
};
// the beat length and first beat whose grid collects the most onset strength over the whole song
export function tempo(env, lo = 88, hi = 132) {
  const s = env.all.map((v, i) => v + env.low[i]),
    T = s.length / FR,
    mean = s.reduce((p, q) => p + q, 0) / s.length;
  const score = (bt, ph, step = 1) => {
    let z = 0,
      n = 0;
    for (let t = ph; t < T; t += bt * step) {
      z += at(s, t);
      n++;
    }
    return z / n / mean;
  };
  const best = (from, to, d, step) => {
    let r = { z: -1 };
    for (let bt = from; bt <= to; bt += d)
      for (let ph = 0; ph < bt; ph += 0.012) {
        const z = score(bt, ph, step);
        if (z > r.z) r = { z, bt, ph };
      }
    return r;
  };
  // coarse on the first 40 s, then fine over the whole song
  const S = s.slice(0, Math.round(40 * FR)),
    full = s.length;
  let c = { z: -1 };
  for (let bt = 60 / hi; bt <= 60 / lo; bt += 0.0008)
    for (let ph = 0; ph < bt; ph += 0.012) {
      let z = 0,
        n = 0;
      for (let t = ph; t * FR < S.length; t += bt) {
        z += at(S, t);
        n++;
      }
      z /= n;
      if (z > c.z) c = { z, bt, ph };
    }
  const f = best(c.bt - 0.0012, c.bt + 0.0012, 0.00004, 1);
  return { bt: f.bt, phase: f.ph, sureness: f.z };
}
// start on a bar line, where the song is full and stays full, best right after a lift
export function start(env, { bt, phase }, beats) {
  const L = env.level,
    T = L.length / FR,
    avg = (a, b) => {
      let z = 0,
        n = 0;
      for (
        let i = Math.max(0, Math.round(a * FR));
        i < Math.min(L.length, Math.round(b * FR));
        i++
      ) {
        z += L[i];
        n++;
      }
      return n ? z / n : 0;
    };
  const whole = avg(0, T),
    bar = [0, 1, 2, 3].map((o) => {
      let z = 0;
      for (let t = phase + o * bt; t < T; t += 4 * bt) z += at(env.low, t);
      return z;
    }),
    off = bar.indexOf(Math.max(...bar));
  let r = { z: -1 };
  for (let t = phase + off * bt; t + beats * bt + 0.5 < T; t += 4 * bt) {
    if (t < 0.05) continue;
    const q = [];
    for (let i = 0; i < beats; i += 4) q.push(avg(t + i * bt, t + (i + 4) * bt));
    const z =
      (q.reduce((a, b) => a + b, 0) / q.length + 0.7 * Math.min(...q)) / whole +
      0.35 * Math.min(2, Math.max(0, avg(t, t + 2 * bt) / (avg(t - 2 * bt, t) + 1e-4) - 1));
    if (z > r.z) r = { z, t };
  }
  return r.t;
}
/** Samples of a WAV made as the first line says; anything else would give a wrong tempo, so it is refused. */
export const read = (f) => {
  const b = fs.readFileSync(f);
  if (
    b.toString('latin1', 0, 4) !== 'RIFF' ||
    b.toString('latin1', 8, 12) !== 'WAVE' ||
    b.readUInt16LE(22) !== 1 ||
    b.readUInt32LE(24) !== RATE ||
    b.readUInt16LE(34) !== 16
  )
    throw new Error(
      `${f}: not a WAV of ${RATE} Hz, mono, 16 bit. Make one: afconvert -f WAVE -d LEI16@22050 -c 1 <song> <song>.wav`,
    );
  const d = b.indexOf('data') + 8,
    x = new Float32Array((b.length - d) >> 1);
  for (let i = 0; i < x.length; i++) x[i] = b.readInt16LE(d + 2 * i) / 32768;
  return x;
};
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // a number among the arguments is how many beats the piece runs, for where to start; 32 when none
  const args = process.argv.slice(2),
    beats = +(args.find((a) => /^\d+$/.test(a)) ?? 32);
  for (const f of args.filter((a) => !/^\d+$/.test(a))) {
    let wav = f;
    if (!f.toLowerCase().endsWith('.wav')) {
      wav = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'beat-')), 'song.wav');
      execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@22050', '-c', '1', f, wav]);
    }
    const x = read(wav);
    if (wav !== f) fs.rmSync(path.dirname(wav), { recursive: true });
    const env = envelopes(x),
      t = tempo(env),
      s = start(env, t, beats);
    console.log(
      JSON.stringify({
        id: path.basename(f, path.extname(f)),
        bpm: +(60 / t.bt).toFixed(2),
        beat: +t.bt.toFixed(5),
        start: s && +s.toFixed(3),
        sureness: +t.sureness.toFixed(2),
      }),
    );
  }
}
