import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_REPORT_DAYS, parseReportRange } from './report-range.js';

const DAY_MS = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

describe('report range', () => {
  it('returns the dates as calendar dates', () => {
    expect(parseReportRange('2026-02-28', '2026-03-01')).toEqual({
      ok: true,
      value: { from: '2026-02-28', to: '2026-03-01' },
    });
    expect(MAX_REPORT_DAYS).toBe(366);
  });

  it.each([
    ['', '2026-11-01', ['from']],
    ['2026-11-01', '2026-13-01', ['to']],
    ['2026-02-29', 'soon', ['from', 'to']],
  ])('names the field that is not a real date (%j, %j)', (from, to, fields) => {
    expect(parseReportRange(from, to)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { fields } },
    });
  });

  it('accepts exactly the forward ranges of 1 to 366 days', () => {
    const start = Date.UTC(2020, 0, 1);
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3_000 }),
        fc.integer({ min: -400, max: 400 }),
        (offset, span) => {
          const from = iso(start + offset * DAY_MS);
          const to = iso(start + (offset + span) * DAY_MS);
          const days = span + 1;
          expect(parseReportRange(from, to).ok).toBe(days >= 1 && days <= MAX_REPORT_DAYS);
        },
      ),
    );
  });
});
