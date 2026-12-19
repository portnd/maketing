import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { ruleFiles, loadRule, applyRules, audit, fromWrong } from '../rules.mjs';

const HOUSE = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'rules');
const rule = (name) => loadRule(path.join(HOUSE, name + '.mjs'), HOUSE);
const brand = {
  shopLabel: 'Shop • Town',
  end: { word: 'Shop', punch: 'Nails', lines: ['Mall, 2nd floor', 'LINE: @shop'] },
};
const lib = { nails: { kind: 'stock', nails: true }, cup: { kind: 'stock' } };
const film = (o) => ({
  post: { caption: '' },
  brand,
  lib,
  secs: 24,
  runs: [],
  samples: [],
  frames: [],
  ...o,
});

test('every house rule says what was said and the rule it became', async () => {
  const files = ruleFiles(HOUSE);
  assert.ok(files.length >= 4);
  for (const f of files) {
    const r = await loadRule(f, HOUSE);
    assert.ok(r.said && r.rule, f);
  }
});

test('a rule that breaks or answers wrongly is a problem, not a pass', () => {
  const broken = {
    name: 'b',
    rule: 'r',
    check: () => {
      throw new Error('boom');
    },
  };
  const odd = { name: 'o', rule: 'r', check: () => 'yes' };
  assert.deepEqual(applyRules([broken, odd], film({})), [
    'b broke: boom',
    'o broke: check() must return a list',
  ]);
});

test('a brand rule is loaded from its own folder and refused without said and rule', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-'));
  fs.writeFileSync(path.join(dir, 'a.mjs'), 'export default { check: () => [] };');
  await assert.rejects(
    loadRule(path.join(dir, 'a.mjs'), dir),
    /exports \{ said, rule, from, check/,
  );
  fs.rmSync(dir, { recursive: true });
});

test('the address under a headline in a clip fails, in the closing sign it passes', async () => {
  const r = await rule('address-in-sign');
  const under = film({
    runs: [
      { text: 'NEW NAILS', from: 0, to: 4 },
      { text: 'Mall, 2nd floor', from: 1, to: 4 },
    ],
  });
  const end = film({
    runs: [
      { text: 'NEW NAILS', from: 0, to: 4 },
      { text: 'Shop', from: 19, to: 24 },
      { text: 'Mall, 2nd floor', from: 19.5, to: 24 },
    ],
  });
  assert.equal(applyRules([r], under).length, 1);
  assert.deepEqual(applyRules([r], end), []);
  const word = (text) => ({ text, role: 'label' });
  const still = (n, ...texts) => ({ fmt: 'feed', n, words: texts.map(word), pics: [] });
  const early = film({
    frames: [still(1, 'NEW NAILS', 'Mall, 2nd floor'), still(2, 'Shop', 'Mall, 2nd floor')],
  });
  assert.match(
    applyRules([r], early)[0],
    /feed 1: "Mall, 2nd floor" stands before the last picture/,
  );
});

test('a clip without nails, or with nails only late, fails', async () => {
  const r = await rule('product-first');
  const s = (t, ...pics) => ({ t, words: [], pics });
  assert.match(applyRules([r], film({ samples: [s(0, 'cup'), s(20, 'cup')] }))[0], /never shows/);
  assert.match(
    applyRules([r], film({ samples: [s(0, 'cup'), s(15, 'nails')] }))[0],
    /first shows at 15/,
  );
  assert.deepEqual(applyRules([r], film({ samples: [s(0, 'cup'), s(3, 'nails')] })), []);
});

test('the same hand filling every feed picture fails', async () => {
  const r = await rule('feed-not-one-hand');
  const f = (n, share) => ({ fmt: 'feed', n, words: [], pics: [{ id: 'nails', k: 1, share }] });
  assert.equal(applyRules([r], film({ frames: [f(1, 0.5), f(2, 0.52), f(3, 0.5)] })).length, 1);
  assert.deepEqual(applyRules([r], film({ frames: [f(1, 0.5), f(2, 0.2), f(3, 0.5)] })), []);
});

test('words that tell the reader not to call fail, an invitation passes', async () => {
  const r = await rule('invite');
  assert.equal(applyRules([r], film({ post: { caption: 'ไม่ต้องโทร ทักแชทได้เลย' } })).length, 1);
  assert.deepEqual(applyRules([r], film({ post: { caption: 'ทัก LINE จองคิวได้เลย' } })), []);
});

test('the brand name never leaves a clip for more than a moment', async () => {
  const r = (await import('../rules/name-on-screen.mjs')).default;
  const named = (t) => ({ t, words: [], pics: [], shop: true });
  const bare = (t) => ({ t, words: [], pics: [], shop: false });
  const run = (samples) =>
    applyRules([r], { post: { id: 'x' }, brand: { shopLabel: 'Shop' }, samples });
  assert.match(run([named(0), bare(1), bare(1.3), named(1.6)])[0], /from 1.00 s to 1.60 s/);
  assert.deepEqual(run([named(0), bare(1), named(1.1)]), []);
  assert.deepEqual(run([named(0), { t: 1, words: ['Shop'], pics: [], shop: false }, named(2)]), []);
});

test('a rule says it came from the founder, a reviewer or research, and when', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-'));
  const write = (name, from) =>
    fs.writeFileSync(
      path.join(dir, name + '.mjs'),
      `export default { said: 's', rule: 'r', ${from ? `from: ${from},` : ''} check: () => [] };`,
    );
  write('none');
  write('maker', "{ by: 'maker', date: '2026-12-19' }");
  write('empty', '{}');
  write('nodate', "{ by: 'founder' }");
  write('ok', "{ by: 'founder', date: '2026-12-19', post: 'p' }");
  // a rule from before sources were kept still runs, and is marked so the audit lists it
  assert.equal((await loadRule(path.join(dir, 'none.mjs'), dir)).unsourced, true);
  await assert.rejects(loadRule(path.join(dir, 'empty.mjs'), dir), /never writes one itself/);
  await assert.rejects(loadRule(path.join(dir, 'maker.mjs'), dir), /never writes one itself/);
  await assert.rejects(loadRule(path.join(dir, 'nodate.mjs'), dir), /YYYY-MM-DD/);
  assert.equal((await loadRule(path.join(dir, 'ok.mjs'), dir)).from.by, 'founder');
  assert.equal(fromWrong({ by: 'research', date: '2026-12-18' }), '');
  fs.rmSync(dir, { recursive: true });
});

test('the audit calls a rule that flags a good piece wrong, and one that flags nothing idle', () => {
  const from = { by: 'reviewer', date: '2026-12-18' };
  const rules = [
    { name: 'a', from },
    { name: 'b', from },
    { name: 'c', from },
    { name: 'd', unsourced: true },
  ];
  const hits = new Map([
    ['a', ['bad1']],
    ['b', ['bad1', 'sample']],
  ]);
  const rows = audit(rules, hits, [{ id: 'bad1' }, { id: 'sample', good: 'founder, 19 Dec 2026' }]);
  assert.deepEqual(
    rows.map((r) => [r.name, r.verdict, r.onGood]),
    [
      ['a', 'catches', []],
      ['b', 'WRONG', ['sample']],
      ['c', 'idle', []],
      ['d', 'NOSOURCE', []],
    ],
  );
});
