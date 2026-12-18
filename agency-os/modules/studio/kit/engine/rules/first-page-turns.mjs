// Found by the independent reviewer of the highlighter piece (01a287ff-a887-76e5-940e-80ae8cbb320c), 18 Dec 2026.
// The joke (WORK WORK WORK WORK, then the pen marks one line and it says FUN) was staged inside one page: the
// Thai line changed at 3.7 s, but the same photograph and the same headline stood from 0 to 7.8 s. A new line
// under the same picture is not a new page. CRAFT: "The first page never holds longer than 5 s".
const LIMIT = 5;
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
export default {
  said: 'The first page runs 7.8 s. The cause is that the joke was staged as a highlight swap inside one page instead of a change of picture. Change the picture by about 4 s',
  exempt: {
    '06-hello-nails':
      'made before this rule; its opening bubble HELLO? stays to 5.5 s while the chat piles up under it, half a second past the limit',
  },
  rule: 'the first page of a clip turns by 5 s: by then its pictures change, or none of the words that opened it is still on screen',
  check({ post, samples }) {
    if (post.stills || !samples?.length) return [];
    // the page as it opens: the first sample in which anything is written
    const first = samples.find((s) => s.words.length) ?? samples[0];
    const turn = samples.find(
      (s) =>
        s.t > first.t &&
        (!same(s.pics, first.pics) || !first.words.some((w) => s.words.includes(w))),
    );
    const at = turn ? turn.t : Infinity;
    return at > LIMIT + 1e-6
      ? [
          `the first page (${first.words.slice(0, 3).join(' / ') || 'a picture'}) stands until ${Number.isFinite(at) ? at.toFixed(1) + ' s' : 'the end'}, past ${LIMIT} s`,
        ]
      : [];
  },
};
