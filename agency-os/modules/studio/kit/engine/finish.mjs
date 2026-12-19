// node engine/finish.mjs <picture> <retouched|clean|none> "<what you saw on the sheet>" ["<why a missing part is hidden on purpose>"]
// Checks the body, writes a side-by-side sheet to retouch/sheets/ and signs the picture off for this exact file.
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import { sanitizedPath } from './paths.mjs';
import { SKIN } from './check.mjs';
import { tool } from './setup.mjs';
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url))),
  [id, skin, looked, hidden] = process.argv.slice(2),
  file = path.join(ROOT, 'pictures/library.json');
const lib = JSON.parse(fs.readFileSync(file, 'utf8')),
  p = typeof id === 'string' && Object.hasOwn(lib, id) ? lib[id] : undefined;
if (!p) {
  console.log('no such picture');
  process.exit(2);
}
const jpg = sanitizedPath(ROOT, 'pictures', id + '.jpg'),
  cut = sanitizedPath(ROOT, 'pictures', id + '-cut.png'),
  sheets = path.join(ROOT, 'retouch/sheets');
fs.mkdirSync(sheets, { recursive: true });
const r = JSON.parse(
  spawnSync(tool('bodycheck'), p.cut ? [jpg, cut, sanitizedPath(sheets, id + '.png')] : [jpg], {
    encoding: 'utf8',
  }).stdout,
);
const notes = [...r.fail, ...r.look].map((x) => `${x.what} at ${x.at}`);
console.log(id, r.status, notes.join(' | '));
if (!skin) process.exit(0);
if (!SKIN.includes(skin) || !looked) {
  console.log('say what was done to the skin (' + SKIN.join(', ') + ') and what you saw');
  process.exit(2);
}
p.finish = {
  skin,
  looked,
  body: r.status,
  ...(hidden && { hidden }),
  flagged: notes,
  // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_sha1 -- a fingerprint that tells a picture changed after its check (check.mjs), not a defence against a forged picture; the libraries' finish records hold SHA-1
  file: createHash('sha1')
    .update(fs.readFileSync(p.cut ? cut : jpg))
    .digest('hex'),
  date: new Date().toISOString().slice(0, 10),
};
fs.writeFileSync(file, JSON.stringify(lib, null, 1) + '\n');
