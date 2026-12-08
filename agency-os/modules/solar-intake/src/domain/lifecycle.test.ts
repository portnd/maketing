import { describe, expect, it } from 'vitest';
import { INTAKE_STATUSES, MAX_QUOTE_SATANG, changeStatus, isFinalStatus } from './lifecycle.js';

describe('changeStatus', () => {
  it.each([
    ['new', 'contacted'],
    ['new', 'survey_scheduled'],
    ['contacted', 'survey_scheduled'],
    ['survey_scheduled', 'surveyed'],
    ['survey_scheduled', 'contacted'],
    ['quoted', 'won'],
    ['new', 'withdrawn'],
    ['surveyed', 'lost'],
  ] as const)('moves %s → %s', (from, to) => {
    expect(changeStatus(from, { to })).toEqual({
      ok: true,
      value: { status: to, quoteSatang: null },
    });
  });

  it('records the amount when quoting, and again when the quote is revised', () => {
    expect(changeStatus('surveyed', { to: 'quoted', quoteSatang: 15_900_000 })).toEqual({
      ok: true,
      value: { status: 'quoted', quoteSatang: 15_900_000 },
    });
    expect(changeStatus('quoted', { to: 'quoted', quoteSatang: 14_900_000 }).ok).toBe(true);
  });

  it.each([undefined, null, 0, 1.5, MAX_QUOTE_SATANG + 1])(
    'refuses a quote of %s',
    (quoteSatang) => {
      const change =
        quoteSatang === undefined
          ? { to: 'quoted' as const }
          : { to: 'quoted' as const, quoteSatang };
      const result = changeStatus('surveyed', change);
      expect(!result.ok && result.error.details).toEqual({ field: 'quoteSatang' });
    },
  );

  it.each([
    ['new', 'won'],
    ['contacted', 'quoted'],
    ['won', 'lost'],
    ['withdrawn', 'new'],
    ['quoted', 'surveyed'],
  ] as const)('refuses %s → %s', (from, to) => {
    const result = changeStatus(from, { to, quoteSatang: 1 });
    expect(!result.ok && result.error.details).toEqual({ field: 'status' });
  });
});

describe('isFinalStatus', () => {
  it('ends at won, lost and withdrawn only', () => {
    expect(INTAKE_STATUSES.filter(isFinalStatus)).toEqual(['won', 'lost', 'withdrawn']);
  });
});
