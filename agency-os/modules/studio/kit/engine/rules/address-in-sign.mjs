// In a clip, the address and the contact come with the closing sign, never while a headline is up.
// Stills are left out: approved piece 03 sets the address under its last line on a feed picture.
export default {
  said: 'The location should not be here (it stood under the headline)',
  rule: 'in a clip, address and contact come with the closing sign',
  check({ brand, runs }) {
    const end = brand.end ?? {};
    const lines = end.lines ?? [];
    const sign = [end.word, end.punch, ...lines, brand.shopLabel].filter(Boolean);
    const isAddress = (text) => lines.some((l) => text.includes(l));
    const isSign = (text) => sign.some((s) => s === text || s.includes(text) || text.includes(s));
    const out = [];
    for (const a of runs.filter((r) => isAddress(r.text)))
      for (const r of runs)
        if (!isSign(r.text) && r.from < a.to - 0.2 && a.from < r.to - 0.2)
          out.push(
            `"${a.text}" stands with "${r.text}" at ${Math.max(a.from, r.from).toFixed(1)} s`,
          );
    return [...new Set(out)];
  },
};
