// Found by the independent reviewer of the highlighter piece (01a287ff-a887-76e5-940e-80ae8cbb320c), 18 Dec 2026.
// After the last line arrived on the price page at 17.8 s, nothing on screen changed until the sign at 24.0 s.
// CRAFT: the reference films change what you see every 3 to 5 s.
const LIMIT = 5.5; // seconds; the reference pieces stay under it
const key = (s) => [...s.words].sort().join('|') + '#' + [...s.pics].sort().join('|');
export default {
  said: 'After its last line arrives at 17.8 s, the price page sits still until 24.0 s. The price page also needs a second beat instead of holding still for about 6 s',
  rule: 'before the closing sign, nothing stands unchanged on screen for more than 5.5 s: a new line, a new picture or a new page by then',
  check({ post, brand, samples, secs }) {
    if (post.stills || !samples?.length) return [];
    const signWord = brand.end?.word;
    // the closing sign is left out: it starts where the sign's word first stands
    const signAt = samples.find((s) => s.words.some((w) => w === signWord))?.t ?? secs;
    const out = [];
    let from = samples[0].t,
      k = key(samples[0]);
    for (const s of [
      ...samples.filter((x) => x.t < signAt),
      { t: signAt, words: ['§'], pics: [] },
    ]) {
      if (key(s) === k) continue;
      if (s.t - from > LIMIT + 1e-6)
        out.push(
          `nothing changes from ${from.toFixed(1)} s to ${s.t.toFixed(1)} s (${(s.t - from).toFixed(1)} s)`,
        );
      from = s.t;
      k = key(s);
    }
    return out;
  },
};
