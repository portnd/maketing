import { describe, expect, it } from 'vitest';
import { timerPause } from './timer-pause.js';

describe('timerPause', () => {
  it('waits the whole time when nobody leaves', async () => {
    const started = Date.now();
    await expect(timerPause(20, new AbortController().signal)).resolves.toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(15);
  });

  it('ends at once, with false, when the caller leaves', async () => {
    const leaving = new AbortController();
    const started = Date.now();
    const pause = timerPause(10_000, leaving.signal);
    leaving.abort();
    await expect(pause).resolves.toBe(false);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('does not wait at all for a caller that already left', async () => {
    await expect(timerPause(10_000, AbortSignal.abort())).resolves.toBe(false);
  });
});
