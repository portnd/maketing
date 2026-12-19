// A set of feed pictures is not the same picture three times.
export default {
  from: { by: 'reviewer', date: '2026-12-18' },
  said: 'The same hand, the same size, in all three pictures of a set',
  rule: 'the feed pictures of a set do not all show the same picture large',
  check({ frames }) {
    const feed = frames.filter((f) => f.fmt === 'feed');
    if (feed.length < 2) return [];
    const big = (f) => f.pics.filter((p) => p.share > 0.15);
    const [first, ...rest] = feed;
    return big(first)
      .filter((p) =>
        rest.every((f) =>
          big(f).some((q) => q.id === p.id && Math.abs(q.share - p.share) <= 0.15 * p.share),
        ),
      )
      .map((p) => `${p.id} fills the same part of all ${feed.length} feed pictures`);
  },
};
