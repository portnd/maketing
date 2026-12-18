// The address and the contact belong to the closing sign and the caption. Founder: "The location
// should not be here". Research, 18 Dec 2026: no platform guide puts an address on screen during an ad;
// Meta and local-business guides put it in the caption, the profile and the call to action, one
// message per picture, and an end card that says what you get and what to do.
export default {
  said: 'The location should not be here (it stood under the headline)',
  rule: 'address and contact only in the closing sign of a clip, on the last picture of a set, and in the caption',
  exempt: {
    '03-eight-am': 'made before the research; its sixth story sets the address under GOOD MORNING',
  },
  check({ post, brand, runs, frames }) {
    const end = brand.end ?? {};
    const lines = end.lines ?? [];
    // the post's own closing lines (post.end) are part of its sign too
    const sign = [
      end.word,
      end.punch,
      ...lines,
      brand.shopLabel,
      ...(Array.isArray(post?.end) ? post.end : []),
    ].filter(Boolean);
    const isAddress = (text) => lines.some((l) => text.includes(l));
    const isSign = (text) => sign.some((s) => s === text || s.includes(text) || text.includes(s));
    const out = [];
    for (const a of runs.filter((r) => isAddress(r.text)))
      for (const r of runs)
        if (!isSign(r.text) && r.from < a.to - 0.2 && a.from < r.to - 0.2)
          out.push(
            `"${a.text}" stands with "${r.text}" at ${Math.max(a.from, r.from).toFixed(1)} s`,
          );
    for (const fmt of ['feed', 'story']) {
      const mine = frames.filter((f) => f.fmt === fmt);
      for (const f of mine.slice(0, -1)) {
        const w = f.words.find((x) => x.role !== 'shop' && isAddress(x.text));
        if (w) out.push(`${fmt} ${f.n}: "${w.text}" stands before the last picture`);
      }
    }
    return [...new Set(out)];
  },
};
