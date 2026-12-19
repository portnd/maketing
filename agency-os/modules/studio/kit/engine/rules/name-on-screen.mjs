// Found by the independent reviewer of the party-invitation piece (01a287de-ae35-7709-a756-235142cfc26d), 18 Dec 2026.
// The shop label was left out of the frames where the card's doors close for the last time, before the closing sign
// is drawn: for about 0.3 s no brand name stood on screen. A move between two pages must carry the name across.
const GAP = 0.2; // seconds a name may be missing, a frame or two while one hands over to the other
export default {
  from: { by: 'reviewer', date: '2026-12-18', post: '01a287de-ae35-7709-a756-235142cfc26d' },
  said: 'From about 28.15 to 28.45 s no brand name is on screen: the shop label drops when the doors close, and the sign is only drawn later',
  rule: 'the brand name (the shop label, or the closing sign) never leaves the screen in a clip for more than 0.2 s, transitions included',
  check({ post, brand, samples }) {
    if (post.stills || !samples?.length) return [];
    const names = [brand.shopLabel, brand.end?.word].filter(Boolean);
    const named = (s) => s.shop || s.words.some((w) => names.some((n) => w.includes(n)));
    const out = [];
    let from = null;
    for (const s of [...samples, { t: Infinity, words: names, shop: true }]) {
      if (!named(s)) {
        if (from === null) from = s.t;
        continue;
      }
      if (from !== null && s.t !== Infinity && s.t - from > GAP)
        out.push(`no brand name on screen from ${from.toFixed(2)} s to ${s.t.toFixed(2)} s`);
      from = null;
    }
    return out;
  },
};
