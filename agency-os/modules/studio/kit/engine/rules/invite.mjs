// Words invite; they never close a door on the reader.
const CLOSED = /ไม่ต้อง(?:โทร|ทัก|มา|จอง|รอ)|ห้าม/;
export default {
  from: { by: 'founder', date: '2026-12-17' },
  said: 'It is like telling the customer not to call. Some do not find it easy to type ("no need to call")',
  rule: 'invite, never close a door',
  check({ post, runs, frames }) {
    const texts = [
      ...runs.map((r) => r.text),
      ...frames.flatMap((f) => f.words.map((w) => w.text)),
      post.caption ?? '',
    ];
    return [...new Set(texts.filter((t) => CLOSED.test(t)))].map(
      (t) => `"${t.slice(0, 60)}" tells the reader not to`,
    );
  },
};
