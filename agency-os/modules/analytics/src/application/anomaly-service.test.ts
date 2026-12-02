import type { TenantId, UserId } from '@agency-os/kernel';
import { ManualClock } from '@agency-os/testing';
import { describe, expect, it } from 'vitest';
import type { DetectedAnomaly } from '../domain/anomaly-detection.js';
import type { BrandId } from '../domain/connection.js';
import { addDays, type LocalDate } from '../domain/local-date.js';
import type { MetricPoint } from '../domain/marketing-metrics.js';
import {
  createAnomalyService,
  MAX_ANOMALY_PAGE,
  SCAN_TENANT_PAGE,
  type ActiveConnection,
  type AnomalyId,
  type AnomalyStore,
  type AnomalyView,
} from './anomaly-service.js';

const TENANT = '01938f3e-0000-7000-8000-000000000001' as TenantId;
const BRAND = '01938f3e-0000-7000-8000-000000000003' as BrandId;
const ACKNOWLEDGER = '01938f3e-0000-7000-8000-000000000009' as UserId;
const ANOMALY = '01938f3e-0000-7000-8000-0000000000a9' as AnomalyId;
const d = (value: string) => value as LocalDate;

function view(id: string, overrides: Partial<AnomalyView> = {}): AnomalyView {
  return {
    id: id as AnomalyId,
    brandId: BRAND,
    metric: 'sessions',
    date: d('2026-11-30'),
    value: 0,
    expected: 100,
    deviationPct: -100,
    zScore: -20,
    baselineSize: 8,
    direction: 'down',
    severity: 'critical',
    currency: null,
    status: 'open',
    acknowledgedBy: null,
    acknowledgedAt: null,
    createdAt: new Date('2026-12-01T02:00:00Z'),
    ...overrides,
  };
}

class FakeStore implements AnomalyStore {
  tenants: TenantId[] = [];
  connections: ActiveConnection[] = [];
  points: MetricPoint[] = [];
  rows: AnomalyView[] = [];
  readonly recorded: { anomalies: readonly DetectedAnomaly[]; workflowId: string }[] = [];
  readonly totalsQueries: unknown[] = [];
  readonly listQueries: unknown[] = [];
  readonly acknowledgements: unknown[] = [];

  listScanTenants(page: { after?: TenantId; limit: number }) {
    const after = page.after;
    return Promise.resolve(
      this.tenants.filter((id) => after === undefined || id > after).slice(0, page.limit),
    );
  }
  activeConnections() {
    return Promise.resolve(this.connections);
  }
  dailyTotals(tenantId: TenantId, query: unknown) {
    this.totalsQueries.push([tenantId, query]);
    return Promise.resolve(this.points);
  }
  recordAnomalies(
    _tenantId: TenantId,
    anomalies: readonly DetectedAnomaly[],
    run: { workflowId: string },
  ) {
    this.recorded.push({ anomalies, workflowId: run.workflowId });
    return Promise.resolve(
      anomalies.slice(1).map((_, index) => `id-${String(index)}` as AnomalyId),
    );
  }
  listAnomalies(_ref: unknown, query: unknown) {
    this.listQueries.push(query);
    return Promise.resolve(this.rows);
  }
  acknowledge(ref: unknown, by: unknown) {
    this.acknowledgements.push([ref, by]);
    return Promise.resolve(this.rows[0]);
  }
}

function setup() {
  const store = new FakeStore();
  // 09:00 in Bangkok on 2026-12-02.
  const clock = new ManualClock('2026-12-02T02:00:00Z');
  return { store, clock, service: createAnomalyService({ store, clock }) };
}

describe('anomaly scan', () => {
  it('pages through the tenants to scan', async () => {
    const { store, service } = setup();
    store.tenants = Array.from(
      { length: SCAN_TENANT_PAGE + 1 },
      (_, index) => `01938f3e-0000-7000-8000-${String(index).padStart(12, '0')}` as TenantId,
    );
    const first = await service.listScanTenants(undefined);
    expect(first.tenantIds).toHaveLength(SCAN_TENANT_PAGE);
    expect(first.next).toBe(store.tenants[SCAN_TENANT_PAGE - 1]);
    const second = await service.listScanTenants(first.next);
    expect(second).toEqual({ tenantIds: [store.tenants[SCAN_TENANT_PAGE]] });
  });

  it('does nothing for a tenant whose connections have not synced yet', async () => {
    const { store, service } = setup();
    store.connections = [
      { brandId: BRAND, provider: 'ga4', historyStart: d('2026-01-01'), syncedThrough: null },
    ];
    expect(await service.scanTenant(TENANT, 'wf-1')).toEqual({
      series: 0,
      detected: 0,
      recorded: 0,
    });
    expect(store.totalsQueries).toEqual([]);
  });

  it('reads 90 days of active facts up to today in Bangkok and records what it detects', async () => {
    const { store, service } = setup();
    store.connections = [
      {
        brandId: BRAND,
        provider: 'ga4',
        historyStart: d('2026-01-01'),
        syncedThrough: d('2026-11-30'),
      },
    ];
    // 100 sessions a day, then nothing on the last synced day: one critical drop.
    store.points = Array.from({ length: 70 }, (_, index) => ({
      brandId: BRAND,
      metric: 'sessions' as const,
      date: addDays(d('2026-09-21'), index),
      value: 100,
      currency: null,
    }));
    const outcome = await service.scanTenant(TENANT, 'wf-1');
    expect(store.totalsQueries).toEqual([
      [TENANT, { activeOnly: true, range: { from: '2026-09-03', to: '2026-12-02' } }],
    ]);
    expect(outcome).toEqual({ series: 3, detected: 1, recorded: 0 });
    expect(store.recorded).toEqual([
      {
        workflowId: 'wf-1',
        anomalies: [
          expect.objectContaining({ metric: 'sessions', date: '2026-11-30', direction: 'down' }),
        ],
      },
    ]);
  });

  it('skips the write when nothing was detected', async () => {
    const { store, service } = setup();
    store.connections = [
      {
        brandId: BRAND,
        provider: 'ga4',
        historyStart: d('2026-01-01'),
        syncedThrough: d('2026-11-30'),
      },
    ];
    expect(await service.scanTenant(TENANT, 'wf-1')).toEqual({
      series: 3,
      detected: 0,
      recorded: 0,
    });
    expect(store.recorded).toEqual([]);
  });
});

describe('anomaly list', () => {
  it('asks for one more row than the page to know whether more follow', async () => {
    const { store, service } = setup();
    store.rows = [view('a3'), view('a2'), view('a1')];
    const result = await service.listAnomalies({
      tenantId: TENANT,
      brandId: BRAND,
      status: 'open',
      limit: 2,
      after: ANOMALY,
    });
    expect(store.listQueries).toEqual([{ status: 'open', after: ANOMALY, limit: 3 }]);
    expect(result).toEqual({
      ok: true,
      value: { items: [view('a3'), view('a2')], nextAfter: 'a2' },
    });
  });

  it('has no next page when the last one is short', async () => {
    const { store, service } = setup();
    store.rows = [view('a1')];
    const result = await service.listAnomalies({ tenantId: TENANT, brandId: BRAND, limit: 2 });
    expect(store.listQueries).toEqual([{ limit: 3 }]);
    expect(result).toEqual({ ok: true, value: { items: [view('a1')] } });
  });

  it.each([0, MAX_ANOMALY_PAGE + 1, 1.5])('refuses a page size of %s', async (limit) => {
    const { service } = setup();
    const result = await service.listAnomalies({ tenantId: TENANT, brandId: BRAND, limit });
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
  });
});

describe('acknowledge', () => {
  it('acknowledges as the user at the current time', async () => {
    const { store, service } = setup();
    const acknowledged = view(ANOMALY, {
      status: 'acknowledged',
      acknowledgedBy: ACKNOWLEDGER,
      acknowledgedAt: new Date('2026-12-02T02:00:00Z'),
    });
    store.rows = [acknowledged];
    const result = await service.acknowledge({
      tenantId: TENANT,
      brandId: BRAND,
      anomalyId: ANOMALY,
      userId: ACKNOWLEDGER,
    });
    expect(result).toEqual({ ok: true, value: acknowledged });
    expect(store.acknowledgements).toEqual([
      [
        { tenantId: TENANT, brandId: BRAND, anomalyId: ANOMALY },
        { userId: ACKNOWLEDGER, at: new Date('2026-12-02T02:00:00Z') },
      ],
    ]);
  });

  it('reports an unknown anomaly as not found', async () => {
    const { service } = setup();
    const result = await service.acknowledge({
      tenantId: TENANT,
      brandId: BRAND,
      anomalyId: ANOMALY,
      userId: ACKNOWLEDGER,
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});
