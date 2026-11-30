import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { currentContext, runWithContext } from './context.js';

describe('request context', () => {
  it('is undefined outside of a unit of work', () => {
    expect(currentContext()).toBeUndefined();
  });

  it('is available synchronously inside the unit of work and returns its result', () => {
    const result = runWithContext({ requestId: 'r-1' }, () => currentContext()?.requestId);
    expect(result).toBe('r-1');
  });

  it('survives async boundaries', async () => {
    const seen = await runWithContext({ requestId: 'r-2', tenantId: 't-1' }, async () => {
      await sleep(1);
      return currentContext();
    });
    expect(seen).toEqual({ requestId: 'r-2', tenantId: 't-1' });
  });

  it('keeps concurrent units of work isolated from each other', async () => {
    // Later units finish first, so their continuations interleave with the earlier ones.
    const work = (id: string, index: number) =>
      runWithContext({ requestId: id }, async () => {
        await sleep(8 - index * 2);
        return currentContext()?.requestId;
      });
    const results = await Promise.all(['a', 'b', 'c', 'd'].map(work));
    expect(results).toEqual(['a', 'b', 'c', 'd']);
  });

  it('restores the outer context after a nested unit of work', () => {
    runWithContext({ requestId: 'outer' }, () => {
      runWithContext({ requestId: 'inner' }, () => {
        expect(currentContext()?.requestId).toBe('inner');
      });
      expect(currentContext()?.requestId).toBe('outer');
    });
  });
});
