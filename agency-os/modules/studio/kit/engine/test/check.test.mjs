import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkBrand,
  checkFinish,
  checkWords,
  checkSitters,
  sceneWords,
  holds,
  wordsByPicture,
  picsOf,
} from '../check.mjs';
const brand = {
  contact: 'LINE',
  facts: {
    gel: { numbers: ['750'], mustSay: 'สีเจล' },
    lash: { mustSay: 'ขนตา' },
    place: { numbers: ['3', '2', 'A214'], mustSay: 'King Square' },
  },
  forbidden: ['รักษา', 'อันดับหนึ่ง', 'best', 'ดวง'],
  forbiddenExcept: ['ดวงตา'],
  approvedClaims: [{ text: 'อันดับหนึ่งเรื่องเล็บดูสวยสุขภาพดี' }],
};
const lib = {
  a: { kind: 'stock', cut: true, page: 'u', licenceChecked: 'd', use: 'core', status: null },
  loud: { kind: 'stock', page: 'u', licenceChecked: 'd', use: 'campaign' },
  raw: { kind: 'stock', use: 'core' },
  cup: { kind: 'work', cut: true, use: 'core', hold: 'ask the client' },
  old: { kind: 'stock', page: 'u', licenceChecked: 'd', use: 'core', status: 'reserve: broken' },
  black: {
    kind: 'stock',
    page: 'u',
    licenceChecked: 'd',
    use: 'core',
    houseLook: { fits: false, why: 'the black tag melts into the black jacket' },
  },
};
const post = (o = {}, s = {}) => ({
  id: 'x',
  clip: false,
  job: 'book',
  caption: 'สีเจล 750 บาท ทัก LINE',
  facts: ['gel'],
  scenes: [{ picture: 'a', word: '750.', label: 'สีเจลมือ ทุกสี', ...s }],
  ...o,
});
const has = (list, part) =>
  assert.ok(
    list.some((x) => x.includes(part)),
    `${part} not in ${JSON.stringify(list)}`,
  );
test('a sound post passes', () => assert.deepEqual(checkWords(post(), brand, lib), []));
test('a number nobody confirmed fails', () =>
  has(checkWords(post({ caption: 'สีเจล 750 บาท ลด 20' }), brand, lib), 'number 20'));
test('1,200 is read as one number', () =>
  has(checkWords(post({ caption: 'สีเจล 1,200' }), brand, lib), 'number 1,200'));
test('a price without what it buys fails', () =>
  has(checkWords(post({}, { label: 'ทุกสี' }), brand, lib), 'appears without'));
test('unknown fact fails', () =>
  has(checkWords(post({ facts: ['nope'] }), brand, lib), 'unknown fact'));
test('forbidden words fail, also in capitals', () => {
  has(checkWords(post({ caption: 'สีเจล รักษาเล็บ' }), brand, lib), 'รักษา');
  has(checkWords(post({}, { punch: 'BEST' }), brand, lib), 'best');
});
test('a word that holds a forbidden one is no claim when the brand lists it', () => {
  assert.deepEqual(checkWords(post({ caption: 'สีเจล 750 บาท ทัก LINE ดวงตาสวย' }), brand, lib), []);
  has(checkWords(post({ caption: 'สีเจล 750 บาท ทัก LINE ดวงดี' }), brand, lib), 'ดวง');
});
test('a fact with no number is checked for its words', () => {
  const lash = post({
    facts: ['lash'],
    caption: 'ต่อขนตา ทัก LINE',
    scenes: [{ picture: 'a', word: 'Lash.', label: 'ขนตา' }],
  });
  assert.deepEqual(checkWords(lash, brand, lib), []);
});
test('the founder-approved line passes, other wording does not', () => {
  assert.deepEqual(
    checkWords(post({ caption: 'ทัก LINE สีเจล อันดับหนึ่งเรื่องเล็บดูสวยสุขภาพดี' }), brand, lib),
    [],
  );
  has(checkWords(post({ caption: 'สีเจล ร้านอันดับหนึ่ง' }), brand, lib), 'อันดับหนึ่ง');
});
test('picture rules', () => {
  has(checkWords(post({}, { picture: 'zz' }), brand, lib), 'no picture');
  has(checkWords(post({}, { picture: 'raw' }), brand, lib), 'licence');
  has(checkWords(post({}, { picture: 'old' }), brand, lib), 'reserve');
  has(checkWords(post({}, { picture: 'loud' }), brand, lib), 'campaign');
  assert.deepEqual(checkWords(post({ campaign: 'summer' }, { picture: 'loud' }), brand, lib), []);
});
test("stock is never called the brand's work, real work may be", () => {
  has(checkWords(post({}, { label: 'สีเจล งานจริงจากร้าน' }), brand, lib), "brand's work");
  assert.deepEqual(
    checkWords(post({}, { picture: 'cup', label: 'สีเจล งานจริงจากร้าน' }), brand, lib),
    [],
  );
});
test('same picture twice, long headline, missing job and caption', () => {
  const p = post();
  p.scenes.push({ ...p.scenes[0] });
  has(checkWords(p, brand, lib), 'used twice');
  has(checkWords(post({}, { word: 'A HEADLINE TOO LONG' }), brand, lib), 'longer');
  has(checkWords(post({ job: '' }), brand, lib), 'job');
  has(checkWords(post({ caption: '', facts: [] }, { word: 'HI' }), brand, lib), 'no caption');
});
test('a post expires after its last day in Bangkok', () => {
  const p = post({ until: '2027-01-01' });
  assert.deepEqual(checkWords(p, brand, lib, new Date('2027-01-01T16:00:00Z')), []);
  has(checkWords(p, brand, lib, new Date('2027-01-01T18:00:00Z')), 'expired');
});
test('holds come from the post and from its pictures', () => {
  assert.deepEqual(holds(post(), lib), []);
  assert.deepEqual(holds(post({ hold: 'logo' }, { picture: 'cup' }), lib), [
    'logo',
    'ask the client',
  ]);
});
test('a hold about one fact waits only for a post that says it', () => {
  const priced = { ...lib, cup: { ...lib.cup, holdWith: ['gel'] } };
  assert.deepEqual(holds(post({}, { picture: 'cup' }), priced), ['ask the client']);
  assert.deepEqual(holds(post({ facts: ['place'] }, { picture: 'cup' }), priced), []);
  assert.deepEqual(holds(post({ facts: undefined }, { picture: 'cup' }), priced), []);
});
test('a caption must say how to reach the brand', () =>
  has(checkWords(post({ caption: 'สีเจล 750 บาท' }), brand, lib), 'reach the brand: LINE'));

const done = { skin: 'retouched', body: 'CLEAR', looked: 'clean edges', file: 'abc' },
  one = (f) => checkFinish({ scenes: [{ picture: 'p' }] }, { p: { finish: f } }, () => 'abc');
test('a finished picture passes', () => assert.deepEqual(one(done), []));
test('a picture without retouch, body check or a look is refused', () => {
  has(one(undefined), 'not retouched');
  has(one({ ...done, skin: 'later' }), 'skin');
  has(one({ ...done, body: 'FAIL' }), 'missing');
  has(one({ ...done, looked: '' }), 'looked');
});
test('a part hidden on purpose needs a written reason', () =>
  assert.deepEqual(one({ ...done, body: 'FAIL', hidden: 'thumb behind the hand' }), []));
test('a picture changed after its check is refused', () =>
  has(one({ ...done, file: 'old' }), 'changed after'));

test('a brand file must hold what every piece needs', () => {
  assert.deepEqual(
    checkBrand({
      name: 'A',
      shopLabel: 'A • B',
      end: { word: 'A', lines: ['LINE'] },
      facts: { place: { numbers: [] } },
      forbidden: [],
    }),
    [],
  );
  assert.equal(checkBrand({}).length, 5);
  has(checkBrand({ facts: {} }), 'facts.place');
});

test('a picture that does not fit the house look is refused in the house world only', () => {
  has(
    checkWords(post({ world: 'cut' }, { picture: 'black' }), brand, lib),
    'does not fit the house look',
  );
  assert.deepEqual(checkWords(post({ world: 'pace' }, { picture: 'black' }), brand, lib), []);
});

test('each picture of a cut keeps the words that stand on it; loose words go to the first', () => {
  const post = {
    cut: [
      { scene: 'page', pic: 'found', head: 'One color?', line: 'นิ้วละสี' },
      { scene: 'page', pic: 'shop', head: 'Sweet', accent: 'pink.', line: 'งานจริงจากร้าน' },
      { scene: 'sign' },
    ],
  };
  assert.deepEqual(
    wordsByPicture(
      post,
      ['found', 'shop'],
      ['ONE COLOR?', 'นิ้วละสี', 'SWEET', 'งานจริงจากร้าน', 'ทัก LINE'],
    ),
    [
      { picture: 'found', label: 'One color? นิ้วละสี ทัก LINE' },
      { picture: 'shop', label: 'Sweet pink. งานจริงจากร้าน' },
    ],
  );
  // a drawn world has no cut: every word goes to the first picture, as before
  assert.deepEqual(wordsByPicture({}, ['a', 'b'], ['x', 'y']), [
    { picture: 'a', label: 'x y' },
    { picture: 'b', label: '' },
  ]);
});

test('a picture a house world was tried on and refused is refused in that world only', () => {
  const tried = {
    ...lib,
    sit: {
      kind: 'stock',
      page: 'u',
      licenceChecked: 'd',
      use: 'core',
      houseLook: { fits: true, doodle: { fits: false, why: 'no feet to stand on the floor' } },
    },
  };
  has(
    checkWords(post({ world: 'doodle' }, { picture: 'sit' }), brand, tried),
    'no feet to stand on',
  );
  assert.deepEqual(checkWords(post({ world: 'cut' }, { picture: 'sit' }), brand, tried), []);
  // the bare finding is the cut's: a doodle post does not inherit it
  assert.deepEqual(checkWords(post({ world: 'doodle' }, { picture: 'black' }), brand, lib), []);
});

test('a doodle sitter is a measured cut-out person; the room says what it lacks', () => {
  const sitters = {
    ok: { cut: true, face: [1, 1, 2, 2], floor: [450, 1570], heightM: 1.05 },
    bare: { cut: true, face: [1, 1, 2, 2] },
    flat: { face: [1, 1, 2, 2], floor: [1, 2], heightM: 1 },
    hand: { cut: true, kind: 'work', nailBox: [1, 1, 2, 2], floor: [1, 2], heightM: 1 },
    giant: { cut: true, face: [1, 1, 2, 2], floor: [1, 2], heightM: 9 },
  };
  const cut = (pic, scene = 'room') => ({ world: 'doodle', cut: [{ scene, pic }] });
  assert.deepEqual(checkSitters(cut('ok'), sitters), []);
  has(checkSitters(cut('bare'), sitters), 'needs floor and heightM');
  has(checkSitters(cut('flat'), sitters), 'is a cut-out');
  has(checkSitters(cut('hand'), sitters), 'is a person');
  has(checkSitters(cut('giant'), sitters), 'needs heightM');
  has(checkSitters(cut('bare', 'sign'), sitters), 'needs floor');
  // a print is no sitter, another world has none, and a picture the library lacks is named elsewhere
  assert.deepEqual(checkSitters(cut('hand', 'print'), sitters), []);
  assert.deepEqual(checkSitters({ ...cut('bare'), world: 'cut' }, sitters), []);
  assert.deepEqual(checkSitters(cut('nope'), sitters), []);
  assert.deepEqual(checkSitters({ world: 'doodle' }, sitters), []);
});

test("a house world's scene says every word it sets: headline, accent and line first, then its own copy", () => {
  const c = {
    scene: 'spread',
    beats: 13,
    pic: 'hand',
    view: 'left',
    at: [1, 2],
    place: { story: { fx: 0.6 } },
    big: '2,000',
    body: 'Old gel off.',
    line: 'ทั้งเซ็ต 2,000 บาท',
    head: 'Full set.',
    lines: [{ big: '18', head: 'Holiday looks' }],
    flash: { top: 'ทั้งเซ็ต', big: '2,000' },
  };
  assert.deepEqual(sceneWords(c), [
    'Full set.',
    'ทั้งเซ็ต 2,000 บาท',
    '2,000',
    'Old gel off.',
    '18',
    'Holiday looks',
    'ทั้งเซ็ต',
  ]);
  // the price on a spread is said with the Thai line that names what it buys, on the same picture
  const [first, hand] = wordsByPicture(
    { cut: [{ pic: 'sit', head: 'x' }, c] },
    ['sit', 'hand'],
    ['FACULTY'],
  );
  assert.equal(first.label, 'x FACULTY');
  assert.match(hand.label, /^Full set\. ทั้งเซ็ต 2,000 บาท 2,000 Old gel off\./);
});

test('layout values of the new house worlds are no words: grounds, cell kinds, cell places, beats, film frames', () => {
  // a type page's ground and a grid cell's kind, place and beat never stand on screen
  assert.deepEqual(sceneWords({ scene: 'words', ground: 'ink', head: '750', over: 'ONE PRICE.' }), [
    '750',
    'ONE PRICE.',
  ]);
  assert.deepEqual(
    sceneWords({
      scene: 'page',
      line: 'ทั้งเซ็ต 2,000 บาท',
      cells: [
        { kind: 'number', cell: [0, 0, 1, 1], ground: 'ink', beat: 1, big: '2,000', unit: 'บาท' },
        { kind: 'word', cell: [1, 0], ground: 'signature', word: 'ALL/IN.' },
        { kind: 'list', cell: [0, 1, 1, 2], items: ['ล้างสีเก่า', 'Care Gel'] },
        { kind: 'cutout', cell: [1, 1, 1, 2], pic: 'hand' },
      ],
    }),
    ['ทั้งเซ็ต 2,000 บาท', '2,000', 'บาท', 'ALL/IN.', 'ล้างสีเก่า', 'Care Gel'],
  );
  // a film strip's frames are picture ids, its mark a place; a chat's typing bubble has no words, its lines do
  assert.deepEqual(
    sceneWords({
      scene: 'roll',
      strips: [[{ pic: 'a', ground: true }, 'b'], ['c']],
      mark: [0, 0],
      head: 'Pick',
      accent: 'yours.',
    }),
    ['Pick', 'yours.'],
  );
  assert.deepEqual(
    sceneWords({
      scene: 'chat',
      headAt: 3,
      lines: [{ me: 'สวัสดีค่ะ', at: 0.2 }, { shop: 'typing' }, { pic: 'hand', focus: [1, 2] }],
      accent: { text: 'None.', on: 0 },
    }),
    ['None.', 'สวัสดีค่ะ'],
  );
});

test("a grid page's words stand on the pictures of its cells; the cut's pages keep theirs", () => {
  assert.deepEqual(picsOf({ scene: 'page', pic: 'p' }), ['p']);
  assert.deepEqual(
    picsOf({ cells: [{ kind: 'word' }, { pic: 'a' }, { pic: 'b' }, { pic: 'a' }] }),
    ['a', 'b'],
  );
  assert.deepEqual(picsOf({ scene: 'sign' }), []);
  assert.deepEqual(picsOf(undefined), []);
  const post = {
    world: 'grid',
    cut: [
      {
        scene: 'page',
        line: 'Holiday มี 18 ลาย',
        cells: [
          { kind: 'word', cell: [0, 0, 2, 1], word: 'Holiday', accent: 'set.' },
          { kind: 'cutout', cell: [0, 1, 1, 2], pic: 'sit' },
        ],
      },
      {
        scene: 'page',
        line: 'ทั้งเซ็ต 2,000 บาท',
        cells: [
          { kind: 'number', cell: [0, 0], ground: 'ink', big: '2,000', unit: 'บาท' },
          { kind: 'photo', cell: [1, 0], pic: 'shop' },
          { kind: 'cutout', cell: [0, 1, 1, 2], pic: 'hand' },
        ],
      },
      { scene: 'sign', pic: 'sit' },
    ],
  };
  const [sit, shop, hand] = wordsByPicture(
    post,
    ['sit', 'shop', 'hand'],
    ['Holiday', 'ทั้งเซ็ต 2,000 บาท', 'Faculty'],
  );
  assert.equal(sit.label, 'Holiday มี 18 ลาย Holiday set. Faculty');
  // the price is said with the words that name what it buys, on every picture of its page
  assert.equal(shop.label, 'ทั้งเซ็ต 2,000 บาท 2,000 บาท');
  assert.equal(hand.label, shop.label);
  // and no layout value is read as a word on a picture
  assert.doesNotMatch(sit.label + shop.label, /ink|number|cutout/);
});
