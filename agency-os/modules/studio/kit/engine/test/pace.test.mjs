import test from 'node:test';
import assert from 'node:assert/strict';
import {
  letters,
  readTime,
  needs,
  runs,
  checkPace,
  checkSlow,
  checkStill,
  checkLength,
  play,
  songBeats,
  RULE,
} from '../pace.mjs';
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.011, `${a} is not ${b}`);
const film = (pages, step = 0.1) => {
  const s = [];
  let t = 0;
  for (const [sec, ...words] of pages) {
    for (let i = 0; i < Math.round(sec / step); i++)
      s.push({ t: +(t + i * step).toFixed(3), words });
    t += sec;
  }
  return [s, t];
};
test('tone marks and vowels above or below are not counted as letters', () => {
  assert.equal(letters('กั้'), 1);
  assert.equal(letters('ที่นี่'), 2);
  assert.equal(letters('ABC 750'), 0);
});
test('reading time adds Thai letters and English words, each word once, known words free', () => {
  near(readTime('NICE NAILS'), 2 * RULE.word);
  near(readTime('มา 750'), 2 / RULE.thai + RULE.word);
  near(readTime(['GIFT CARD', 'Gift Card']), 2 * RULE.word);
  near(readTime('LINE: Orchard Nails', ['Orchard', 'Nails']), RULE.word);
  assert.equal(readTime(''), 0);
});
test('even one short word stands for the least time', () => assert.equal(needs('JOY'), RULE.least));
test('a line counts once, where it stands longest', () => {
  const [s, end] = film([
      [1, 'A'],
      [1, 'B'],
      [3, 'A'],
    ]),
    r = runs(s, end).find((x) => x.text === 'A');
  near(r.to - r.from, 3);
});
test('a page that leaves too soon fails', () => {
  const [s, end] = film([
      [1.2, 'ปล่อยมือกับเท้าให้เราดูแล'],
      [5, 'OK'],
    ]),
    { bad } = checkPace(s, end);
  assert.equal(bad.length, 1);
  assert.ok(bad[0].has < bad[0].need);
});
test('lines that share one stretch share its time', () => {
  const a = 'ปล่อยมือกับเท้าให้เรา',
    b = 'เปิดทุกวันตั้งแต่เช้าเลย',
    one = film([
      [3.4, a],
      [5, 'OK'],
    ]),
    two = film([
      [3.4, a, b],
      [5, 'OK'],
    ]);
  assert.equal(checkPace(...one).bad.length, 0);
  assert.equal(checkPace(...two).bad.length, 2);
});
test('the film length has a floor and a ceiling', () => {
  assert.match(checkLength(8), /8\.0 s/);
  assert.match(checkLength(40), /40\.0 s/);
  assert.equal(checkLength(24), '');
});
test('a scene plays, then waits just before its end', () => {
  const S = [
    [4, 0, 2],
    [6, 5, 8, { rate: 0.5 }],
  ];
  assert.equal(songBeats(S), 10);
  near(play(S, 1).b, 1);
  near(play(S, 3.5).b, 1.99);
  near(play(S, 4).b, 5);
  near(play(S, 6).b, 6);
  near(play(S, 9.99).b, 7.99);
});
test('the push-in starts again with a cut and runs on through a joined scene', () => {
  const S = [
    [4, 0, 2],
    [2, 2, 3],
    [2, 3, 4, { on: true }],
  ];
  near(play(S, 2).push, 0.5);
  near(play(S, 4).push, 0);
  near(play(S, 6).push, 0.5);
});

test('a film that waits too long fails, the pace of the reference ones passes', () => {
  const sign = ['Faculty', 'King Square'];
  const slow = film([
    [6.8, 'NEW MONTH.', 'เลือกได้ทุกสี'],
    [12, 'NEW MONTH.', 'ผสมกี่สีก็ได้'],
    [6, ...sign],
  ]);
  const why = checkSlow(runs(...slow), slow[1]);
  assert.ok(why.some((x) => x.startsWith('nothing new is said until 6.8 s')));
  assert.ok(why.some((x) => x.includes('"NEW MONTH." stays')));
  const good = film([
    [3.6, 'HOW MUCH?'],
    [4.4, 'ราคานี้รวมอะไรบ้าง'],
    [3.4, 'ผสมกี่สีก็ได้'],
    [6.7, '750', 'รวม'],
    [5, ...sign],
  ]);
  assert.deepEqual(checkSlow(runs(...good), good[1]), []);
});
test('a long silence in the middle fails', () => {
  const [s, end] = film([
    [3, 'ONE'],
    [8, 'TWO'],
    [4, 'THREE'],
    [5, 'Faculty'],
  ]);
  assert.ok(
    checkSlow(runs(s, end), end).some((x) => x.startsWith('nothing new is said from 3.0 s')),
  );
});

test('a page that only creeps closer stands still; a new crop or line moves it on', () => {
  const at = (t, words, box = [0, 0, 1000, 1000]) => ({
    t,
    words,
    pics: ['a'],
    boxes: { pics: [{ id: 'a', box }] },
  });
  const creep = [0, 1, 2, 3, 4, 5].map((t) => at(t, ['ONE'], [0, 0, 1000 + 5 * t, 1000 + 5 * t]));
  assert.deepEqual(checkStill(creep, 20), [
    'the frame stands still from 0.0 s to 13.5 s: change the crop, the pose or the picture at least every 3.5 s, the opening by 5 s (a push-in of a few percent or a new caption under the same photo is not a change)',
  ]);
  const moving = [];
  for (let t = 0; t < 13.5; t += 0.5)
    moving.push(at(t, [t < 6 ? 'ONE' : 'TWO'], [0, 0, 1000 + 40 * t, 1000]));
  assert.deepEqual(checkStill(moving, 20), []);
  const cut = [
    at(0, ['ONE']),
    at(3, ['ONE']),
    at(3.2, ['ONE'], [0, 0, 1300, 1300]),
    at(6.5, ['ONE'], [0, 0, 1300, 1300]),
    at(6.6, ['TWO']),
  ];
  assert.deepEqual(checkStill(cut, 13.6), []);
});

test('a new caption under the same photo is no change; on a page with no photo it is', () => {
  const at = (t, words, pics = ['a']) => ({
    t,
    words,
    pics,
    boxes: { pics: pics.map((id) => ({ id, box: [0, 0, 1000, 1000] })) },
  });
  const caps = [0, 2, 4, 6].map((t, i) => at(t, ['PRICE', 'line ' + String(i)]));
  assert.equal(checkStill(caps, 14.5).length, 1);
  const bare = [0, 2, 4, 6].map((t, i) => at(t, ['line ' + String(i)], []));
  assert.deepEqual(checkStill(bare, 14.5), []);
});

test('a page held up to the closing sign is caught where the photos end', () => {
  const at = (t, pics = ['a']) => ({
    t,
    words: ['ONE PRICE'],
    pics,
    boxes: { pics: pics.map((id) => ({ id, box: [0, 0, 1000, 1000] })) },
  });
  const film = [at(18, ['b']), at(19), at(22), at(23.8), at(23.9, []), at(28, [])];
  assert.deepEqual(checkStill(film, 28.8), [
    'the frame stands still from 19.0 s to 23.9 s: change the crop, the pose or the picture at least every 3.5 s, the opening by 5 s (a push-in of a few percent or a new caption under the same photo is not a change)',
  ]);
});
