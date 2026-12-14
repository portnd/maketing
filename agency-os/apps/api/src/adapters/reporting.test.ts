import { AppError, err, ok, type TenantId, type UserId } from '@agency-os/kernel';
import type {
  BaselineView,
  BrandId,
  ObservationView,
  ProgressReport,
  ReportingService,
} from '@agency-os/reporting';
import { describe, expect, it, vi } from 'vitest';
import {
  createReportingAdapter,
  createReportingAnalytics,
  createReportingBooking,
  createReportingBrands,
  createReportingContent,
  createReportingLocalSearch,
  createReportingPipeline,
  toFigureDto,
} from './reporting.js';

const TENANT = '01938f3e-0000-7000-8000-000000000001' as TenantId;
const BRAND = '01938f3e-0000-7000-8000-000000000003' as BrandId;
const MEMBER = '01938f3e-0000-7000-8000-0000000000a1' as UserId;
const SCOPE = { tenantId: TENANT, userId: MEMBER };
const REF = { tenantId: TENANT, brandId: BRAND };
const AT = new Date('2026-12-01T03:00:00.000Z');
type Day = Parameters<ReturnType<typeof createReportingPipeline>['activity']>[1]['from'];
const RANGE = { from: '2026-11-23' as Day, to: '2026-11-29' as Day };

const baseline = (overrides: Partial<BaselineView> = {}): BaselineView =>
  ({
    id: '01938f3e-0000-7000-8000-0000000000d1',
    marketingStart: '2026-11-01',
    windowDays: 28,
    window: { from: '2026-10-04', to: '2026-10-31' },
    status: 'current',
    capturedAt: AT,
    capturedBy: { type: 'user', id: MEMBER },
    note: null,
    supersededAt: null,
    supersededReason: null,
    metrics: [
      {
        metric: 'inquiries',
        currency: null,
        status: 'measured',
        value: 28,
        coveredDays: 28,
        observedOn: null,
      },
      {
        metric: 'line_friends',
        currency: null,
        status: 'measured',
        value: 120,
        coveredDays: null,
        observedOn: '2026-10-31',
      },
      {
        metric: 'search_clicks',
        currency: null,
        status: 'not_tracked',
        value: null,
        coveredDays: null,
        observedOn: null,
      },
    ],
    ...overrides,
  }) as BaselineView;

const observation = (overrides: Partial<ObservationView> = {}): ObservationView =>
  ({
    id: '01938f3e-0000-7000-8000-0000000000d2',
    metric: 'line_friends',
    range: { from: '2026-11-29', to: '2026-11-29' },
    value: 150,
    source: 'client',
    sourceUrl: null,
    note: null,
    recordedBy: { type: 'user', id: MEMBER },
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  }) as ObservationView;

describe('reporting sources', () => {
  it('asks Brand Brain whether the brand exists, and throws its other failures', async () => {
    const getBrand = vi
      .fn()
      .mockResolvedValueOnce(ok({ id: BRAND }))
      .mockResolvedValueOnce(err(new AppError('NOT_FOUND', 'no brand')))
      .mockResolvedValueOnce(err(new AppError('INTERNAL', 'down')));
    const brands = createReportingBrands({ getBrand });
    expect(await brands.exists(REF)).toBe(true);
    expect(await brands.exists(REF)).toBe(false);
    await expect(brands.exists(REF)).rejects.toThrow('down');
    expect(getBrand).toHaveBeenCalledWith({ tenantId: TENANT, brandId: BRAND });
  });

  it('reads analytics connections and the daily totals of active ones', async () => {
    const listConnections = vi.fn().mockResolvedValue([
      {
        provider: 'ga4',
        status: 'active',
        historyStart: '2026-09-01',
        syncedThrough: '2026-11-30',
        id: 'x',
      },
      {
        provider: 'meta_ads',
        status: 'paused',
        historyStart: '2026-10-01',
        syncedThrough: null,
        id: 'y',
      },
    ]);
    const dailyTotals = vi
      .fn()
      .mockResolvedValue([
        { brandId: BRAND, metric: 'revenue', date: '2026-11-24', value: 5000, currency: 'THB' },
      ]);
    const analytics = createReportingAnalytics({
      connections: { listConnections },
      totals: { dailyTotals },
    });
    expect(await analytics.connections(REF)).toEqual([
      {
        provider: 'ga4',
        status: 'active',
        historyStart: '2026-09-01',
        syncedThrough: '2026-11-30',
      },
      { provider: 'meta_ads', status: 'paused', historyStart: '2026-10-01', syncedThrough: null },
    ]);
    expect(await analytics.dailyPoints(REF, RANGE)).toEqual([
      { metric: 'revenue', date: '2026-11-24', value: 5000, currency: 'THB' },
    ]);
    expect(listConnections).toHaveBeenCalledWith({ tenantId: TENANT, brandId: BRAND });
    expect(dailyTotals).toHaveBeenCalledWith(TENANT, {
      brandId: BRAND,
      activeOnly: true,
      range: { from: '2026-11-23', to: '2026-11-29' },
    });
  });

  it('combines the listings of a brand into one rating', async () => {
    const localSearch = createReportingLocalSearch({
      reviewActivity: () =>
        Promise.resolve({
          firstReviewedOn: '2025-01-01',
          lastImportedOn: '2026-11-30',
          reviewsInRange: 4,
        }),
      latestSnapshots: vi
        .fn()
        .mockResolvedValueOnce([
          { locationId: 'a', capturedOn: '2026-11-28', ratingX100: 460, reviewCount: 25 },
          { locationId: 'b', capturedOn: '2026-11-20', ratingX100: 500, reviewCount: 5 },
        ])
        .mockResolvedValueOnce([]),
    });
    expect(await localSearch.reviewActivity(REF, RANGE)).toEqual({
      firstReviewedOn: '2025-01-01',
      lastImportedOn: '2026-11-30',
      reviewsInRange: 4,
    });
    expect(await localSearch.ratingIn(REF, RANGE)).toEqual({
      ratingX100: 467,
      reviewCount: 30,
      observedOn: '2026-11-20',
    });
    expect(await localSearch.ratingIn(REF, RANGE)).toBeNull();
  });

  it('turns engine activity into metric totals', async () => {
    const pipeline = createReportingPipeline({
      activity: () =>
        Promise.resolve({
          trackedFrom: '2026-10-01',
          dealsCreated: 3,
          won: [
            { currency: 'THB', deals: 2, valueMinor: 500_000 },
            { currency: 'USD', deals: 1, valueMinor: 9_900 },
          ],
        }),
    });
    expect(await pipeline.activity(REF, RANGE)).toEqual({
      trackedFrom: '2026-10-01',
      totals: [
        { metric: 'new_deals', currency: null, value: 3 },
        { metric: 'deals_won', currency: null, value: 2 },
        { metric: 'won_value', currency: 'THB', value: 500_000 },
        { metric: 'deals_won', currency: null, value: 1 },
        { metric: 'won_value', currency: 'USD', value: 9_900 },
      ],
    });
    const booking = createReportingBooking({
      activity: () => Promise.resolve({ trackedFrom: null, requested: 0, completed: 0 }),
    });
    expect(await booking.activity(REF, RANGE)).toEqual({
      trackedFrom: null,
      totals: [
        { metric: 'bookings_requested', currency: null, value: 0 },
        { metric: 'bookings_completed', currency: null, value: 0 },
      ],
    });
    const content = createReportingContent({
      activity: () => Promise.resolve({ trackedFrom: '2026-11-02', published: 5 }),
    });
    expect(await content.activity(REF, RANGE)).toEqual({
      trackedFrom: '2026-11-02',
      totals: [{ metric: 'content_published', currency: null, value: 5 }],
    });
  });
});

describe('reporting adapter', () => {
  const service = (overrides: Partial<ReportingService> = {}): ReportingService => ({
    getBaselines: () => Promise.resolve(ok({ current: baseline(), history: [baseline()] })),
    captureBaseline: () => Promise.resolve(ok(baseline())),
    recordObservation: () => Promise.resolve(ok({ view: observation(), corrected: true })),
    listObservations: () => Promise.resolve(ok([observation()])),
    progressReport: () => Promise.reject(new Error('not scripted')),
    ...overrides,
  });

  it('maps a baseline, leaving out what is unknown', async () => {
    const adapter = createReportingAdapter(service());
    const board = await adapter.getBaselines(SCOPE, BRAND);
    expect(board).toEqual(
      ok({
        current: {
          id: '01938f3e-0000-7000-8000-0000000000d1',
          marketingStart: '2026-11-01',
          windowDays: 28,
          window: { start: '2026-10-04', end: '2026-10-31' },
          status: 'current',
          capturedAt: '2026-12-01T03:00:00.000Z',
          capturedBy: { type: 'user', id: MEMBER },
          metrics: [
            { metric: 'inquiries', currency: null, status: 'measured', value: 28, coveredDays: 28 },
            {
              metric: 'line_friends',
              currency: null,
              status: 'measured',
              value: 120,
              observedOn: '2026-10-31',
            },
            { metric: 'search_clicks', currency: null, status: 'not_tracked' },
          ],
        },
        history: [
          expect.not.objectContaining({ metrics: expect.anything() as unknown }) as unknown,
        ],
      }),
    );
    const replaced = createReportingAdapter(
      service({
        getBaselines: () =>
          Promise.resolve(
            ok({
              current: null,
              history: [
                baseline({
                  status: 'superseded',
                  note: 'แรก',
                  supersededAt: AT,
                  supersededReason: 'วันเริ่มผิด',
                }),
              ],
            }),
          ),
      }),
    );
    expect(await replaced.getBaselines(SCOPE, BRAND)).toEqual(
      ok({
        current: null,
        history: [
          expect.objectContaining({
            status: 'superseded',
            note: 'แรก',
            supersededAt: '2026-12-01T03:00:00.000Z',
            supersededReason: 'วันเริ่มผิด',
          }),
        ],
      }),
    );
  });

  it('captures as the signed-in member', async () => {
    const captureBaseline = vi.fn().mockResolvedValue(ok(baseline()));
    const adapter = createReportingAdapter(service({ captureBaseline }));
    await adapter.captureBaseline(SCOPE, BRAND, { marketingStart: '2026-11-01', windowDays: 56 });
    expect(captureBaseline).toHaveBeenCalledWith({
      tenantId: TENANT,
      brandId: BRAND,
      marketingStart: '2026-11-01',
      windowDays: 56,
      actor: { type: 'user', id: MEMBER },
    });
  });

  it('records and lists observations as DTOs', async () => {
    const recordObservation = vi.fn().mockResolvedValue(
      ok({
        view: observation({ sourceUrl: 'https://page.line.me/x', note: 'จากหน้าเพจ' }),
        corrected: true,
      }),
    );
    const listObservations = vi.fn().mockResolvedValue(ok([observation()]));
    const adapter = createReportingAdapter(service({ recordObservation, listObservations }));
    const body = {
      metric: 'line_friends' as const,
      from: '2026-11-29',
      value: 150,
      source: 'client' as const,
    };
    expect(await adapter.recordObservation(SCOPE, BRAND, body)).toEqual(
      ok({
        observation: expect.objectContaining({
          from: '2026-11-29',
          to: '2026-11-29',
          sourceUrl: 'https://page.line.me/x',
          note: 'จากหน้าเพจ',
          createdAt: '2026-12-01T03:00:00.000Z',
        }) as unknown,
        corrected: true,
      }),
    );
    expect(recordObservation).toHaveBeenCalledWith({
      ...REF,
      ...body,
      actor: { type: 'user', id: MEMBER },
    });
    const listed = await adapter.listObservations(SCOPE, BRAND, { limit: 10 });
    expect(listed).toEqual(
      ok([expect.not.objectContaining({ sourceUrl: expect.anything() as unknown }) as unknown]),
    );
    expect(listObservations).toHaveBeenCalledWith(REF, { limit: 10 });
  });

  it('maps a progress report with and without a baseline', async () => {
    const period = { kind: 'week' as const, from: '2026-11-23', to: '2026-11-29', days: 7 };
    const report = {
      period,
      previousPeriod: { ...period, from: '2026-11-16', to: '2026-11-22' },
      through: '2026-11-29',
      inProgress: false,
      baseline: baseline(),
      weeksSinceStart: 4,
      rows: [
        {
          metric: 'inquiries',
          label: 'คนทักมาสอบถาม',
          area: 'sales',
          kind: 'flow',
          unit: 'count',
          direction: 'up',
          currency: null,
          current: { status: 'measured', value: 21, coveredDays: 7, perDay: 3 },
          previous: { status: 'not_tracked' },
          baseline: { status: 'measured', value: 28, coveredDays: 28, perDay: 1 },
          vsBaseline: { difference: 2, changePct: 200 },
          baselinePace: 7,
          comparedWith: 'baseline',
          verdict: 'improved',
        },
        {
          metric: 'line_friends',
          label: 'เพื่อน LINE OA',
          area: 'audience',
          kind: 'level',
          unit: 'count',
          direction: 'up',
          currency: null,
          current: { status: 'measured', value: 150, observedOn: '2026-11-29' },
          previous: { status: 'measured', value: 140, observedOn: '2026-11-22' },
          baseline: null,
          vsPrevious: { difference: 10, changePct: 7.1 },
          comparedWith: 'previous',
          verdict: 'improved',
        },
      ],
      untracked: ['search_clicks'],
      improved: ['inquiries', 'line_friends'],
      declined: [],
    } as unknown as ProgressReport;
    const progressReport = vi
      .fn()
      .mockResolvedValueOnce(ok(report))
      .mockResolvedValueOnce(ok({ ...report, baseline: null, weeksSinceStart: undefined }));
    const adapter = createReportingAdapter(service({ progressReport }));
    const mapped = await adapter.progressReport(SCOPE, BRAND, { period: 'week' });
    expect(mapped.ok && mapped.value).toMatchObject({
      period: { kind: 'week', start: '2026-11-23', end: '2026-11-29', days: 7 },
      previousPeriod: { start: '2026-11-16', end: '2026-11-22' },
      baseline: { window: { start: '2026-10-04', end: '2026-10-31' } },
      weeksSinceStart: 4,
      improved: ['inquiries', 'line_friends'],
    });
    expect(mapped.ok && mapped.value.rows[1]).not.toHaveProperty('vsBaseline');
    expect(mapped.ok && mapped.value.rows[1]?.baseline).toBeNull();
    expect(progressReport).toHaveBeenCalledWith({ ...REF, period: 'week', start: undefined });
    const bare = await adapter.progressReport(SCOPE, BRAND, {
      period: 'month',
      start: '2026-11-01',
    });
    expect(bare.ok && bare.value.baseline).toBeNull();
    expect(bare.ok && bare.value).not.toHaveProperty('weeksSinceStart');
  });

  it('passes failures through', async () => {
    const adapter = createReportingAdapter(
      service({
        captureBaseline: () => Promise.resolve(err(new AppError('CONFLICT', 'one current'))),
      }),
    );
    const result = await adapter.captureBaseline(SCOPE, BRAND, { marketingStart: '2026-11-01' });
    expect(result.ok).toBe(false);
  });

  it('keeps only the parts of a figure that are known', () => {
    expect(toFigureDto({ status: 'not_tracked' })).toEqual({ status: 'not_tracked' });
  });
});
