// Render Chromes never outlive their run. film.mjs starts headless Chromes with a profile under
// <tmp>/film-*; a run that was killed left them running with nobody to close them (19 Dec 2026:
// one ran for hours, and their profiles filled the disk). Each run first ends the orphans of
// earlier runs, and ends its own when it exits in any way.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The pids of render Chromes whose run is gone (their parent is launchd), from `ps -axo pid,ppid,command`. */
export function orphans(ps, tmp = os.tmpdir()) {
  const marks = [...new Set([tmp, real(tmp)])].map(
    (t) => '--user-data-dir=' + path.join(t, 'film-'),
  );
  return ps
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter(
      (m) =>
        m &&
        m[2] === '1' &&
        m[3].includes('--remote-debugging-pipe') &&
        !m[3].includes('--type=') &&
        marks.some((mark) => m[3].includes(mark)),
    )
    .map((m) => Number(m[1]));
}

function real(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

/** Ends the orphaned render Chromes of earlier runs; returns how many. */
export function sweep() {
  let ps = '';
  try {
    ps = execFileSync('ps', ['-axo', 'pid,ppid,command'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  } catch {
    return 0;
  }
  const gone = orphans(ps);
  for (const pid of gone) {
    try {
      process.kill(pid);
    } catch {}
  }
  return gone.length;
}

/** Ends every child in `kids` when this process exits, is interrupted or is told to stop. */
export function endWith(kids) {
  const end = () => {
    for (const c of kids) if (c.exitCode === null) c.kill('SIGKILL');
  };
  process.on('exit', end);
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'])
    process.once(s, () => {
      end();
      process.exit(130);
    });
}
