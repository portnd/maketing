import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { endWith, orphans } from '../chromes.mjs';

const CH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

test('finds only render Chromes whose run is gone', () => {
  const ps = [
    '  PID  PPID COMMAND',
    `  101     1 ${CH} --headless=new --remote-debugging-pipe --user-data-dir=/tmp/x/film-abc about:blank`,
    `  102   900 ${CH} --headless=new --remote-debugging-pipe --user-data-dir=/tmp/x/film-def about:blank`,
    `  103     1 ${CH} --type=renderer --remote-debugging-pipe --user-data-dir=/tmp/x/film-abc`,
    `  104     1 ${CH} --user-data-dir=/Users/me/Library/Chrome`,
    `  105     1 ${CH} --headless=new --remote-debugging-pipe --user-data-dir=/elsewhere/film-abc`,
    `  106     1 ${CH} --headless=new --remote-debugging-pipe --user-data-dir=/tmp/x/film-abc/job-1 about:blank`,
  ].join('\n');
  assert.deepEqual(orphans(ps, '/tmp/x'), [101, 106]);
});

test('ends its children when the run exits', async () => {
  const child = spawn(process.execPath, [
    '-e',
    `import('${new URL('../chromes.mjs', import.meta.url).href}').then(({ endWith }) => {
       const { spawn } = require('node:child_process');
       const k = spawn('sleep', ['30']);
       endWith([k]);
       console.log(k.pid);
       setTimeout(() => process.exit(0), 200);
     })`,
  ]);
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  await new Promise((r) => child.on('exit', r));
  const pid = Number(out.trim());
  assert.ok(pid > 0);
  await new Promise((r) => setTimeout(r, 100));
  assert.throws(() => process.kill(pid, 0));
  assert.equal(typeof endWith, 'function');
});
