import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { browser, fetchPinned, PINNED, pinnedPath, pinnedUrl, tool, tools } from '../setup.mjs';
test('the browser named by the computer wins, then the known places', () => {
  const none = () => false;
  assert.equal(
    browser({ CHROME: '/x/chrome' }, () => true),
    '/x/chrome',
  );
  assert.equal(
    browser({}, (f) => f === '/usr/bin/chromium', null),
    '/usr/bin/chromium',
  );
  assert.equal(browser({}, none, null), undefined);
  // the house's own browser comes before any Chrome the computer has
  assert.equal(
    browser({}, () => true, '/c/own'),
    '/c/own',
  );
  assert.equal(
    browser({ CHROME: '/x/chrome' }, () => true, '/c/own'),
    '/x/chrome',
  );
});
test('the house browser is one fixed version from Google, checked before it is kept', () => {
  assert.equal(
    pinnedUrl('mac-arm64'),
    `https://storage.googleapis.com/chrome-for-testing-public/${PINNED.version}/mac-arm64/chrome-mac-arm64.zip`,
  );
  assert.match(
    pinnedPath('/c', 'mac-arm64'),
    /\/c\/chromium\/[\d.]+\/chrome-mac-arm64\/Google Chrome for Testing\.app\//,
  );
  assert.equal(pinnedPath('/c', null), null);
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'pin-'));
  // a download whose hash is not Google's is refused and leaves nothing behind
  const fake = (cmd, args) => {
    if (cmd === 'curl') fs.writeFileSync(args[args.indexOf('-o') + 1], 'not chrome');
    else throw new Error('should not unpack');
  };
  assert.throws(() => fetchPinned(cache, 'mac-arm64', fake), /does not match/);
  assert.deepEqual(fs.readdirSync(path.join(cache, 'chromium', PINNED.version)), []);
  assert.deepEqual(
    fs.readdirSync(path.join(cache, 'chromium')).filter((f) => f.endsWith('.zip')),
    [],
  );
  // a computer that is not a known Mac downloads nothing
  assert.equal(
    fetchPinned(cache, null, () => assert.fail('no download')),
    null,
  );
  fs.rmSync(cache, { recursive: true });
});
test('only the tools in this folder are built', () => {
  for (const name of ['enc', 'mux', 'bodycheck', 'retouch', 'matte', 'clipsheet'])
    assert.ok(tools().includes(name), name);
  assert.throws(() => tool('../x'), /no such tool/);
  assert.throws(() => tool('nothing'), /no such tool/);
});
