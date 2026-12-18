// The product, real, early and more than once. Founder: "No picture showing nails?" The timing is
// from research, 18 Dec 2026: Google's ABCDs (with Kantar, about 11,000 ads) put the brand or product
// in the first 5 seconds; Meta's Reels research finds brand and message in the first 5 seconds 1.7x
// more often among the best ads, and the product shown more than once 2.7x.
export default {
  said: 'No picture showing nails? (models in gloves)',
  rule: 'real nails within the first 5 seconds of a clip, on screen for a quarter of it, and in a feed picture',
  exempt: {
    '03-eight-am': 'approved before the research; nails first at 7.1 s',
    '06-hello-nails': 'approved before the research; nails first at 5.5 s',
    '08-gloves-on': 'approved before the research; the gloves come off at 10.3 s',
  },
  check({ post, lib, samples, frames }) {
    const real = (id) =>
      lib[id]?.kind === 'work' || lib[id]?.hero === true || lib[id]?.nails === true;
    const out = [];
    if (!post.stills) {
      const first = samples.find((s) => s.pics.some(real));
      const share = samples.filter((s) => s.pics.some(real)).length / Math.max(1, samples.length);
      if (!first) out.push('the clip never shows the product');
      else {
        if (first.t > 5)
          out.push(`the product first shows at ${first.t.toFixed(1)} s, after the first 5 s`);
        if (share < 0.25)
          out.push(
            `the product is on screen ${Math.round(share * 100)}% of the clip, less than a quarter`,
          );
      }
    }
    const feed = frames.filter((f) => f.fmt === 'feed');
    if (feed.length && !feed.some((f) => f.pics.some((p) => p.share > 0.05 && real(p.id))))
      out.push('no feed picture shows the product');
    return out;
  },
};
