// node engine/setup.mjs   Says whether this computer can make stills and clips, and builds the picture tools it needs.
import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { sanitizedPath } from './paths.mjs';
import { cacheDir } from './fetch.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url)),
  BIN = path.join(HERE, 'bin');
const BROWSERS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
/**
 * The house's own browser for drawing: Google's Chrome for Testing at one fixed version, kept in
 * the cache, so every still and clip is drawn the same way and renders stay off the Chrome the
 * founder browses with, which updates itself (founder, 19 Dec 2026). Its hash is Google's own
 * (x-goog-hash of the download); Google does not sign these builds with a Developer ID.
 */
export const PINNED = {
  version: '159.0.8154.112',
  'mac-arm64': { md5: 'Y9VfEc3ruqUGjXdEEQlbsw==', size: 201509367 },
};
const platform = () =>
  process.platform === 'darwin' ? `mac-${process.arch === 'arm64' ? 'arm64' : 'x64'}` : null;
export const pinnedUrl = (p = platform()) =>
  `https://storage.googleapis.com/chrome-for-testing-public/${PINNED.version}/${p}/chrome-${p}.zip`;
export const pinnedPath = (cache = cacheDir(), p = platform()) =>
  p &&
  sanitizedPath(
    cache,
    'chromium',
    PINNED.version,
    `chrome-${p}`,
    'Google Chrome for Testing.app',
    'Contents',
    'MacOS',
    'Google Chrome for Testing',
  );
// CHROME names another Chrome-like browser on this computer; then the house's own; then any Chrome
export const browser = (env = process.env, has = fs.existsSync, own = pinnedPath()) =>
  [env.CHROME, own, ...BROWSERS].find((f) => f && has(f));

/**
 * Downloads the house's browser when this computer has none yet, checks it against Google's hash
 * and keeps it in the cache; nothing when it is there, or when this computer is not a known Mac.
 */
export function fetchPinned(cache = cacheDir(), p = platform(), run = execFileSync) {
  const want = p && PINNED[p];
  const to = pinnedPath(cache, p);
  if (!want || fs.existsSync(to)) return to && fs.existsSync(to) ? to : null;
  const dir = sanitizedPath(cache, 'chromium', PINNED.version);
  const zip = sanitizedPath(cache, 'chromium', `.${PINNED.version}-${process.pid}.zip`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    run('curl', ['-fsS', '-o', zip, pinnedUrl(p)], { stdio: ['ignore', 'ignore', 'pipe'] });
    // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_md5 -- Google publishes only MD5 (x-goog-hash) for these builds; matching a pinned digest and size needs a second preimage, which MD5 still resists
    const md5 = createHash('md5').update(fs.readFileSync(zip)).digest('base64');
    if (md5 !== want.md5 || fs.statSync(zip).size !== want.size)
      throw new Error("the browser download does not match Google's hash");
    run('ditto', ['-x', '-k', zip, dir]);
  } finally {
    fs.rmSync(zip, { force: true });
  }
  return fs.existsSync(to) ? to : null;
}
export const chrome = () => {
  const f = browser();
  if (!f) throw new Error('no Chrome found: name one in CHROME');
  return f;
};
export const stale = (source, built) =>
  !fs.existsSync(built) || fs.statSync(built).mtimeMs < fs.statSync(source).mtimeMs;
// the tools are written in Swift and built here, the first time each one is used
export const tool = (name) => {
  if (typeof name !== 'string' || !/^[a-z]+$/.test(name)) throw new Error('no such tool: ' + name);
  const source = sanitizedPath(HERE, 'tools', name + '.swift'),
    built = sanitizedPath(BIN, name);
  if (!fs.existsSync(source)) throw new Error('no such tool: ' + name);
  if (stale(source, built)) {
    fs.mkdirSync(BIN, { recursive: true });
    // a tool built for an earlier order from the same source is copied, not built again (seconds each)
    const sha = createHash('sha256').update(fs.readFileSync(source)).digest('hex'),
      kept = sanitizedPath(cacheDir(), 'bin', `${name}-${sha}`);
    if (fs.existsSync(kept)) fs.copyFileSync(kept, built);
    else {
      execFileSync('swiftc', ['-O', source, '-o', built], { stdio: ['ignore', 'ignore', 'pipe'] });
      fs.mkdirSync(path.dirname(kept), { recursive: true });
      fs.copyFileSync(built, `${kept}.${process.pid}`);
      fs.renameSync(`${kept}.${process.pid}`, kept);
    }
    fs.chmodSync(built, 0o755);
  }
  return built;
};
export const tools = () =>
  fs
    .readdirSync(path.join(HERE, 'tools'))
    .filter((f) => f.endsWith('.swift'))
    .map((f) => f.slice(0, -6));
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    fetchPinned();
  } catch (e) {
    console.log(
      "the house browser could not be fetched, using this computer's Chrome: " + e.message,
    );
  }
  const b = browser();
  console.log(
    b
      ? `stills: yes${b === pinnedPath() ? `, in Chrome for Testing ${PINNED.version}` : ''}`
      : 'stills: NO, Chrome is missing',
  );
  try {
    tools().forEach(tool);
    console.log('clips and picture tools: yes, in engine/bin');
  } catch (e) {
    console.log(
      'clips and picture tools: NO, they need a Mac with swiftc: ' +
        String(e.stderr || e.message).split('\n')[0],
    );
  }
  // the files of this workshop, kept for the next order: it downloads only what changed (engine/fetch.mjs)
  execFileSync(process.execPath, [path.join(HERE, 'fetch.mjs'), '--keep', path.dirname(HERE)], {
    stdio: 'inherit',
  });
}
