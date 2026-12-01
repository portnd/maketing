import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { BrandId } from '../domain/connection.js';
import type { LocalDate } from '../domain/local-date.js';
import {
  createMarketingDailyService,
  MAX_MARKETING_DAYS,
  type MarketingDailyStore,
  type MarketingDay,
} from './marketing-daily.js';

const REF = {
  tenantId: '01938f3e-0000-7000-8000-000000000001' as TenantId,
  brandId: '01938f3e-0000-7000-8000-000000000003' as BrandId,
};

const DAY: MarketingDay = {
  date: '2026-11-01' as LocalDate,
  searchClicks: 31,
  searchImpressions: 1_200,
  sessions: 107,
  engagedSessions: 55,
  keyEvents: 2,
  revenueMinor: 0,
  currency: 'THB',
};

function service() {
  const calls: Parameters<MarketingDailyStore['marketingDaily']>[] = [];
  const store: MarketingDailyStore = {
    marketingDaily: (...args) => {
      calls.push(args);
      return Promise.resolve([DAY]);
    },
  };
  return { calls, marketing: createMarketingDailyService({ store }) };
}

describe('marketing daily', () => {
  it('reads the days of the range for the brand', async () => {
    const { calls, marketing } = service();
    const result = await marketing.marketingDaily({ ...REF, from: '2026-11-01', to: '2026-11-28' });
    expect(result).toEqual({ ok: true, value: [DAY] });
    expect(calls).toEqual([[REF, { from: '2026-11-01', to: '2026-11-28' }]]);
  });

  it('accepts a single day and a full year and a day', async () => {
    const { marketing } = service();
    expect(
      (await marketing.marketingDaily({ ...REF, from: '2026-11-01', to: '2026-11-01' })).ok,
    ).toBe(true);
    expect(
      (await marketing.marketingDaily({ ...REF, from: '2025-11-29', to: '2026-11-29' })).ok,
    ).toBe(true);
    expect(MAX_MARKETING_DAYS).toBe(366);
  });

  it.each([
    ['not a date', { from: 'yesterday', to: '2026-11-28' }, ['from']],
    ['an impossible date', { from: '2026-11-01', to: '2026-02-30' }, ['to']],
    ['two bad dates', { from: 'x', to: 'y' }, ['from', 'to']],
    ['a backwards range', { from: '2026-11-28', to: '2026-11-01' }, ['from', 'to']],
    ['more than 366 days', { from: '2025-11-28', to: '2026-11-29' }, ['from', 'to']],
  ])('rejects %s without reading', async (_case, range, fields) => {
    const { calls, marketing } = service();
    expect(await marketing.marketingDaily({ ...REF, ...range })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { fields } },
    });
    expect(calls).toEqual([]);
  });
});
