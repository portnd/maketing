import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { BrandId } from '../domain/connection.js';
import type { LocalDate } from '../domain/local-date.js';
import {
  createMetaAdsReportService,
  MAX_META_ADS_ROWS,
  type MetaAdsCampaignDay,
  type MetaAdsReportStore,
} from './meta-ads-report.js';

const REF = {
  tenantId: '01938f3e-0000-7000-8000-000000000001' as TenantId,
  brandId: '01938f3e-0000-7000-8000-000000000003' as BrandId,
};

const ROW: MetaAdsCampaignDay = {
  date: '2026-11-01' as LocalDate,
  adAccount: 'act_42',
  campaignId: '120200000000001',
  campaignName: 'Sound bath — Bangkok',
  impressions: 12_000,
  clicks: 340,
  spendMinor: 125_050,
  currency: 'THB',
  leads: 9,
  purchases: 2,
  purchaseValueMinor: 500_000,
};

function service() {
  const calls: Parameters<MetaAdsReportStore['metaAdsDaily']>[] = [];
  const store: MetaAdsReportStore = {
    metaAdsDaily: (...args) => {
      calls.push(args);
      return Promise.resolve([ROW]);
    },
  };
  return { calls, reports: createMetaAdsReportService({ store }) };
}

describe('Meta Ads daily report', () => {
  it('reads the campaign days of the range for the brand, capped', async () => {
    const { calls, reports } = service();
    const result = await reports.metaAdsDaily({ ...REF, from: '2026-11-01', to: '2026-11-28' });
    expect(result).toEqual({ ok: true, value: [ROW] });
    expect(calls).toEqual([[REF, { from: '2026-11-01', to: '2026-11-28' }, MAX_META_ADS_ROWS]]);
    expect(MAX_META_ADS_ROWS).toBe(5_000);
  });

  it('accepts a single day and a full year and a day', async () => {
    const { reports } = service();
    expect((await reports.metaAdsDaily({ ...REF, from: '2026-11-01', to: '2026-11-01' })).ok).toBe(
      true,
    );
    expect((await reports.metaAdsDaily({ ...REF, from: '2025-11-29', to: '2026-11-29' })).ok).toBe(
      true,
    );
  });

  it.each([
    ['not a date', { from: 'yesterday', to: '2026-11-28' }, ['from']],
    ['a backwards range', { from: '2026-11-28', to: '2026-11-01' }, ['from', 'to']],
    ['more than 366 days', { from: '2025-11-28', to: '2026-11-29' }, ['from', 'to']],
  ])('rejects %s without reading', async (_case, range, fields) => {
    const { calls, reports } = service();
    expect(await reports.metaAdsDaily({ ...REF, ...range })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { fields } },
    });
    expect(calls).toEqual([]);
  });
});
