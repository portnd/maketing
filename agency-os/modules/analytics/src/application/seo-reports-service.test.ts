import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { BrandId } from '../domain/connection.js';
import type { LocalDate } from '../domain/local-date.js';
import { PAGE_TWO, type QueryPagePerformance } from '../domain/seo-opportunities.js';
import type { DateWindow } from '../domain/sync-plan.js';
import { createSeoReportsService, type SeoReportStore } from './seo-reports-service.js';

const REF = {
  tenantId: '01938f3e-0000-7000-8000-000000000001' as TenantId,
  brandId: '01938f3e-0000-7000-8000-000000000003' as BrandId,
};
const REQUEST = { ...REF, days: 28, minImpressions: 10, limit: 100 };

const row = (query: string, impressions: number, position: number): QueryPagePerformance => ({
  query,
  page: 'https://je.co.th/',
  clicks: 0,
  impressions,
  position,
});

class MemoryStore implements SeoReportStore {
  syncedThrough: LocalDate | null = '2026-11-28' as LocalDate;
  rows: QueryPagePerformance[] = [];
  queries: {
    window: DateWindow;
    positionFrom: number;
    positionTo: number;
    minImpressions: number;
  }[] = [];
  searchConsoleSyncedThrough() {
    return Promise.resolve(this.syncedThrough);
  }
  searchConsolePerformance(
    _ref: unknown,
    query: { window: DateWindow; positionFrom: number; positionTo: number; minImpressions: number },
  ) {
    this.queries.push(query);
    return Promise.resolve(this.rows);
  }
}

describe('SEO reports: page two keywords', () => {
  it('reports the days back from the latest synced day, ranked by estimated gain', async () => {
    const store = new MemoryStore();
    store.rows = [row('small', 50, 12), row('big', 900, 14)];
    const report = await createSeoReportsService({ store }).pageTwoKeywords(REQUEST);
    expect(store.queries).toEqual([
      {
        window: { start: '2026-11-01', end: '2026-11-28' },
        positionFrom: PAGE_TWO.from,
        positionTo: PAGE_TWO.to,
        minImpressions: 10,
      },
    ]);
    expect(report.ok && report.value.window).toEqual({ start: '2026-11-01', end: '2026-11-28' });
    expect(report.ok && report.value.targetPosition).toBe(5);
    expect(report.ok && report.value.items.map((item) => item.query)).toEqual(['big', 'small']);
  });

  it('applies the limit', async () => {
    const store = new MemoryStore();
    store.rows = [row('a', 50, 12), row('b', 60, 12), row('c', 70, 12)];
    const report = await createSeoReportsService({ store }).pageTwoKeywords({
      ...REQUEST,
      limit: 2,
    });
    expect(report.ok && report.value.items).toHaveLength(2);
  });

  it('returns an empty report without querying when nothing has synced yet', async () => {
    const store = new MemoryStore();
    store.syncedThrough = null;
    const report = await createSeoReportsService({ store }).pageTwoKeywords(REQUEST);
    expect(report).toEqual({ ok: true, value: { window: null, targetPosition: 5, items: [] } });
    expect(store.queries).toEqual([]);
  });

  it.each([
    ['days', { days: 6 }],
    ['days', { days: 91 }],
    ['days', { days: 7.5 }],
    ['minImpressions', { minImpressions: 0 }],
    ['limit', { limit: 501 }],
  ])('rejects %s out of range before querying', async (field, overrides) => {
    const store = new MemoryStore();
    const report = await createSeoReportsService({ store }).pageTwoKeywords({
      ...REQUEST,
      ...overrides,
    });
    expect(report).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { fields: [field] } },
    });
    expect(store.queries).toEqual([]);
  });
});
