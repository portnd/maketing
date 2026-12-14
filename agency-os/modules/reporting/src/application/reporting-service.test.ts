import { AppError, err, ok, type TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { LocalDate } from '../domain/period.js';
import type {
  BaselineId,
  BaselineView,
  BrandId,
  BrandRef,
  NewBaseline,
  ObservationId,
  ObservationView,
  ReportingSources,
  ReportingStore,
} from './ports.js';
import { createReportingService } from './reporting-service.js';

const d = (value: string) => value as LocalDate;
const ref: BrandRef = { tenantId: 't-1' as TenantId, brandId: 'b-1' as BrandId };
const actor = { type: 'user' as const, id: 'u-1' };
// 2026-12-14 10:00 in Bangkok: a Monday.
const clock = { now: () => new Date('2026-12-14T03:00:00Z') };

interface Calls {
  readonly ranges: string[];
}

function sources(calls: Calls, overrides: Partial<ReportingSources> = {}): ReportingSources {
  return {
    brands: { exists: (brand) => Promise.resolve(brand.brandId === ref.brandId) },
    analytics: {
      connections: () =>
        Promise.resolve([
          {
            provider: 'ga4',
            status: 'active',
            historyStart: d('2026-01-01'),
            syncedThrough: d('2026-12-13'),
          },
        ]),
      dailyPoints: (_ref, range) => {
        calls.ranges.push(`${range.from}..${range.to}`);
        return Promise.resolve([
          { metric: 'sessions', date: range.from, value: 70, currency: null },
          {
            metric: 'sessions',
            date: range.to,
            value: range.to === '2026-12-13' ? 70 : 0,
            currency: null,
          },
        ]);
      },
    },
    localSearch: {
      reviewActivity: () =>
        Promise.resolve({ firstReviewedOn: null, lastImportedOn: null, reviewsInRange: 0 }),
      ratingIn: () => Promise.resolve(null),
    },
    pipeline: { activity: () => Promise.resolve({ trackedFrom: null, totals: [] }) },
    booking: { activity: () => Promise.resolve({ trackedFrom: null, totals: [] }) },
    content: {
      activity: () =>
        Promise.resolve({
          trackedFrom: d('2026-12-01'),
          totals: [{ metric: 'content_published', currency: null, value: 3 }],
        }),
    },
    ...overrides,
  };
}

function memoryStore(): ReportingStore & { saved: NewBaseline[] } {
  const saved: NewBaseline[] = [];
  let current: BaselineView | null = null;
  const observations: ObservationView[] = [];
  return {
    saved,
    currentBaseline: () => Promise.resolve(current),
    baselineHistory: () => Promise.resolve(current === null ? [] : [current]),
    saveBaseline(_ref, baseline, by) {
      if (current !== null && baseline.replaceReason === null) {
        return Promise.resolve(err(new AppError('CONFLICT', 'exists')));
      }
      saved.push(baseline);
      current = {
        id: `bl-${String(saved.length)}` as BaselineId,
        marketingStart: baseline.marketingStart,
        windowDays: baseline.windowDays,
        window: baseline.window,
        status: 'current',
        capturedAt: clock.now(),
        capturedBy: by,
        note: baseline.note,
        supersededAt: null,
        supersededReason: null,
        metrics: baseline.metrics,
      };
      return Promise.resolve(ok(current));
    },
    recordObservation(_ref, observation, by) {
      const view: ObservationView = {
        id: `ob-${String(observations.length)}` as ObservationId,
        ...observation,
        recordedBy: by,
        createdAt: clock.now(),
        updatedAt: clock.now(),
      };
      observations.push(view);
      return Promise.resolve(ok({ view, corrected: false }));
    },
    listObservations: (_ref, query) => Promise.resolve(observations.slice(0, query.limit)),
    manualFacts: () =>
      Promise.resolve({
        flows: [],
        levels: [{ metric: 'line_friends', observedOn: d('2026-12-13'), value: 150 }],
      }),
  };
}

describe('reporting service', () => {
  it('captures a baseline from every engine over the window before the start', async () => {
    const calls: Calls = { ranges: [] };
    const store = memoryStore();
    const service = createReportingService({ store, sources: sources(calls), clock });
    const result = await service.captureBaseline({ ...ref, marketingStart: '2026-12-14', actor });
    expect(result.ok).toBe(true);
    expect(calls.ranges).toEqual(['2026-11-16..2026-12-13']);
    const metrics = store.saved[0]?.metrics ?? [];
    expect(metrics.find((m) => m.metric === 'sessions')).toMatchObject({
      status: 'measured',
      value: 140,
      coveredDays: 28,
    });
    expect(metrics.find((m) => m.metric === 'content_published')).toMatchObject({
      status: 'partial',
      value: 3,
      coveredDays: 13,
    });
    expect(metrics.find((m) => m.metric === 'line_friends')).toMatchObject({
      value: 150,
      observedOn: '2026-12-13',
    });
    expect(metrics.find((m) => m.metric === 'new_deals')?.status).toBe('not_tracked');
  });

  it('refuses an invalid request or an unknown brand before reading anything', async () => {
    const calls: Calls = { ranges: [] };
    const service = createReportingService({
      store: memoryStore(),
      sources: sources(calls),
      clock,
    });
    const future = await service.captureBaseline({ ...ref, marketingStart: '2026-12-15', actor });
    expect(future.ok || future.error.code).toBe('VALIDATION_FAILED');
    const unknown = await service.captureBaseline({
      ...ref,
      brandId: 'other' as BrandId,
      marketingStart: '2026-12-14',
      actor,
    });
    expect(unknown.ok || unknown.error.code).toBe('NOT_FOUND');
    expect((await service.getBaselines({ ...ref, brandId: 'other' as BrandId })).ok).toBe(false);
    expect(calls.ranges).toEqual([]);
  });

  it('reports the last complete week against the week before and the baseline', async () => {
    const calls: Calls = { ranges: [] };
    const store = memoryStore();
    const service = createReportingService({ store, sources: sources(calls), clock });
    await service.captureBaseline({ ...ref, marketingStart: '2026-11-30', actor });
    calls.ranges.length = 0;
    const result = await service.progressReport({ ...ref, period: 'week' });
    if (!result.ok) throw result.error;
    const report = result.value;
    expect(report.period).toMatchObject({ from: '2026-12-07', to: '2026-12-13' });
    expect(report.previousPeriod).toMatchObject({ from: '2026-11-30', to: '2026-12-06' });
    expect(report).toMatchObject({ through: '2026-12-13', inProgress: false, weeksSinceStart: 2 });
    expect(report.baseline?.marketingStart).toBe('2026-11-30');
    expect(calls.ranges).toEqual(['2026-12-07..2026-12-13', '2026-11-30..2026-12-06']);
    const sessions = report.rows.find((row) => row.metric === 'sessions');
    expect(sessions?.current).toMatchObject({ value: 140, perDay: 20 });
    expect(sessions?.previous).toMatchObject({ value: 70, perDay: 10 });
    expect(sessions?.comparedWith).toBe('baseline');
  });

  it('reports a period still running up to today, and checks the start', async () => {
    const calls: Calls = { ranges: [] };
    const service = createReportingService({
      store: memoryStore(),
      sources: sources(calls),
      clock,
    });
    const running = await service.progressReport({ ...ref, period: 'month', start: '2026-12-01' });
    if (!running.ok) throw running.error;
    expect(running.value).toMatchObject({
      through: '2026-12-14',
      inProgress: true,
      baseline: null,
    });
    expect(running.value.weeksSinceStart).toBeUndefined();
    expect(calls.ranges[0]).toBe('2026-12-01..2026-12-14');
    const bad = await service.progressReport({ ...ref, period: 'week', start: '2026-12-08' });
    expect(bad.ok || bad.error.message).toBe('start must be a Monday (YYYY-MM-DD)');
    const badMonth = await service.progressReport({ ...ref, period: 'month', start: '2026-12-02' });
    expect(badMonth.ok || badMonth.error.details?.['field']).toBe('start');
    const future = await service.progressReport({ ...ref, period: 'month', start: '2027-01-01' });
    expect(future.ok || future.error.message).toBe('start cannot be in a future period');
    const unknown = await service.progressReport({
      ...ref,
      brandId: 'x' as BrandId,
      period: 'week',
    });
    expect(unknown.ok || unknown.error.code).toBe('NOT_FOUND');
  });

  it('records and lists observations, checking the input first', async () => {
    const service = createReportingService({
      store: memoryStore(),
      sources: sources({ ranges: [] }),
      clock,
    });
    const recorded = await service.recordObservation({
      ...ref,
      metric: 'line_friends',
      from: '2026-12-14',
      value: 152,
      source: 'platform_insights',
      actor,
    });
    expect(recorded.ok && recorded.value.view.value).toBe(152);
    const invalid = await service.recordObservation({
      ...ref,
      metric: 'sessions',
      from: '2026-12-14',
      value: 1,
      source: 'team',
      actor,
    });
    expect(invalid.ok || invalid.error.code).toBe('VALIDATION_FAILED');
    const listed = await service.listObservations(ref, {});
    expect(listed.ok && listed.value.length).toBe(1);
    expect((await service.listObservations(ref, { metric: 'sessions' })).ok).toBe(false);
    expect((await service.listObservations(ref, { limit: 0 })).ok).toBe(false);
    expect((await service.listObservations(ref, { limit: 201 })).ok).toBe(false);
    expect((await service.listObservations({ ...ref, brandId: 'x' as BrandId }, {})).ok).toBe(
      false,
    );
  });

  it('lists the current baseline with its history', async () => {
    const store = memoryStore();
    const service = createReportingService({ store, sources: sources({ ranges: [] }), clock });
    expect(await service.getBaselines(ref)).toEqual({
      ok: true,
      value: { current: null, history: [] },
    });
    await service.captureBaseline({ ...ref, marketingStart: '2026-12-01', actor });
    const board = await service.getBaselines(ref);
    expect(board.ok && [board.value.current?.id, board.value.history.length]).toEqual(['bl-1', 1]);
  });
});
