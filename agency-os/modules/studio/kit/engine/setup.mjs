// node engine/setup.mjs   Says whether this computer can make stills and clips, and builds the picture tools it needs.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url)),
  BIN = path.join(HERE, 'bin');
const BROWSERS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
// CHROME names another Chrome-like browser on this computer
export const browser = (env = process.env, has = fs.existsSync) =>
  [env.CHROME, ...BROWSERS].find((f) => f && has(f));
export const chrome = () => {
  const f = browser();
  if (!f) throw new Error('no Chrome found: name one in CHROME');
  return f;
};
export const stale = (source, built) =>
  !fs.existsSync(built) || fs.statSync(built).mtimeMs < fs.statSync(source).mtimeMs;
// the tools are written in Swift and built here, the first time each one is used
export const tool = (name) => {
  const source = path.join(HERE, 'tools', name + '.swift'),
    built = path.join(BIN, name);
  if (!/^[a-z]+$/.test(name) || !fs.existsSync(source)) throw new Error('no such tool: ' + name);
  if (stale(source, built)) {
    fs.mkdirSync(BIN, { recursive: true });
    execFileSync('swiftc', ['-O', source, '-o', built], { stdio: ['ignore', 'ignore', 'pipe'] });
  }
  return built;
};
export const tools = () =>
  fs
    .readdirSync(path.join(HERE, 'tools'))
    .filter((f) => f.endsWith('.swift'))
    .map((f) => f.slice(0, -6));
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const b = browser();
  console.log(b ? 'stills: yes' : 'stills: NO, Chrome is missing');
  try {
    tools().forEach(tool);
    console.log('clips and picture tools: yes, in engine/bin');
  } catch (e) {
    console.log(
      'clips and picture tools: NO, they need a Mac with swiftc: ' +
        String(e.stderr || e.message).split('\n')[0],
    );
  }
}
