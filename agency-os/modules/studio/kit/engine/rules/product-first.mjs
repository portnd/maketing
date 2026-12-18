// The product, real, shown in every clip, and early.
export default {
  said: 'No picture showing nails? (models in gloves)',
  rule: 'the product, real and large, in every film, by the middle of it at the latest',
  check({ post, lib, secs, samples, frames }) {
    const real = (id) =>
      lib[id]?.kind === 'work' || lib[id]?.hero === true || lib[id]?.nails === true;
    const out = [];
    if (!post.stills) {
      const first = samples.find((s) => s.pics.some(real));
      if (!first) out.push('the clip never shows the product');
      else if (first.t > secs / 2)
        out.push(`the product first shows at ${first.t.toFixed(1)} s of ${secs.toFixed(1)} s`);
    }
    const feed = frames.filter((f) => f.fmt === 'feed');
    if (feed.length && !feed.some((f) => f.pics.some((p) => p.share > 0.05 && real(p.id))))
      out.push('no feed picture shows the product');
    return out;
  },
};
