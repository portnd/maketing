import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { sanitizedPath } from '../paths.mjs';

const ROOT = path.resolve('/work/shop');

test('a path built from names stays under its folder, absolute', () => {
  assert.equal(sanitizedPath(ROOT, 'out', 'p1'), path.join(ROOT, 'out', 'p1'));
  assert.equal(
    sanitizedPath(ROOT, 'pictures/library.json'),
    path.join(ROOT, 'pictures', 'library.json'),
  );
  assert.equal(sanitizedPath('relative/dir', 'x.png'), path.resolve('relative/dir', 'x.png'));
  // a name may hold dots; the folder itself is inside it
  assert.equal(sanitizedPath(ROOT, 'a..b.json'), path.join(ROOT, 'a..b.json'));
  assert.equal(sanitizedPath(ROOT, 'out', '..'), path.join(ROOT));
  // an absolute file is allowed when it lies inside
  assert.equal(
    sanitizedPath(ROOT, path.join(ROOT, 'rules', 'r.mjs')),
    path.join(ROOT, 'rules', 'r.mjs'),
  );
});

test('an id or file that would leave the folder is refused', () => {
  for (const parts of [
    ['..'],
    ['out', '..', '..', 'x'],
    ['../shop-other/x'],
    ['/etc/passwd'],
    [path.join(ROOT, '..', 'x')],
  ])
    assert.throws(() => sanitizedPath(ROOT, ...parts), /is not inside/, parts.join('/'));
});

test('a part that is no name is refused', () => {
  for (const part of [undefined, null, '', 3, {}])
    assert.throws(() => sanitizedPath(ROOT, 'pictures', part), /must be a name/);
});
