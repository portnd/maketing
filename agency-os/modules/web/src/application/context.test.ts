import { describe, expect, it } from 'vitest';
import { RANKING_DAYS, rankingRange } from './context.js';

describe('rankingRange', () => {
  it('ends on Search Console’s last synced day, or yesterday in Bangkok without one', () => {
    expect(rankingRange('2026-11-30', new Date('2026-12-03T03:00:00Z'))).toEqual({
      from: '2026-11-03',
      to: '2026-11-30',
    });
    expect(rankingRange(null, new Date('2026-12-02T18:00:00Z'))).toEqual({
      from: '2026-11-05',
      to: '2026-12-02',
    });
    expect(RANKING_DAYS).toBe(28);
  });
});
