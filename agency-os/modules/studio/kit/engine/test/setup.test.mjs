import test from 'node:test';
import assert from 'node:assert/strict';
import { browser, tool, tools } from '../setup.mjs';
test('the browser named by the computer wins, then the known places', () => {
  const none = () => false;
  assert.equal(
    browser({ CHROME: '/x/chrome' }, () => true),
    '/x/chrome',
  );
  assert.equal(
    browser({}, (f) => f === '/usr/bin/chromium'),
    '/usr/bin/chromium',
  );
  assert.equal(browser({}, none), undefined);
});
test('only the tools in this folder are built', () => {
  for (const name of ['enc', 'mux', 'bodycheck', 'retouch', 'matte', 'clipsheet'])
    assert.ok(tools().includes(name), name);
  assert.throws(() => tool('../x'), /no such tool/);
  assert.throws(() => tool('nothing'), /no such tool/);
});
