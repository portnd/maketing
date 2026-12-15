/** The reporting store against PostgreSQL 17: RLS, constraints, supersession and the audit trail. */
import { verifyAuditChain } from '@agency-os/audit';
import { createDatabase, withAccessScope, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { BrandId, BrandRef, NewBaseline } from '../src/application/ports.js';
import type { Observation } from '../src/domain/observation.js';
import type { LocalDate } from '../src/domain/period.js';
import { createReportingStore } from '../src/infrastructure/kysely-reporting-store.js';

const { adminUrl, appUrl } = inject('postgres');
const ids = uuidV7Generator;
const ACTOR = { type: 'agent' as const, id: 'claude-chat' };
const d = (value: string) => value as LocalDate;
const NOW = new Date('2026-12-14T03:00:00Z');

async function newBrand(): Promise<BrandRef> {
  const tenantId = ids.next<'TenantId'>();
  const brandId = ids.next<'BrandId'>() as BrandId;
  await withClient(adminUrl, async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
      tenantId,
      `rp-${randomBytes(5).toString('hex')}`,
    ]);
    await client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'Brand',
    ]);
  });
  return { tenantId, brandId };
}

const baseline = (overrides: Partial<NewBaseline> = {}): NewBaseline => ({
  marketingStart: d('2026-12-14'),
  windowDays: 28,
  window: { from: d('2026-11-16'), to: d('2026-12-13') },
  note: 'ก่อนเริ่มแคมเปญแรก',
  replaceReason: null,
  metrics: [
    {
      metric: 'sessions',
      currency: null,
      status: 'measured',
      value: 900,
      coveredDays: 28,
      observedOn: null,
    },
    {
      metric: 'revenue',
      currency: 'THB',
      status: 'partial',
      value: 120_000,
      coveredDays: 20,
      observedOn: null,
    },
    {
      metric: 'revenue',
      currency: 'USD',
      status: 'partial',
      value: 5_000,
      coveredDays: 20,
      observedOn: null,
    },
    {
      metric: 'line_friends',
      currency: null,
      status: 'measured',
      value: 240,
      coveredDays: null,
      observedOn: d('2026-12-13'),
    },
    {
      metric: 'gbp_rating',
      currency: null,
      status: 'not_tracked',
      value: null,
      coveredDays: null,
      observedOn: null,
    },
  ],
  ...overrides,
});

const observation = (overrides: Partial<Observation> = {}): Observation => ({
  metric: 'inquiries',
  range: { from: d('2026-11-01'), to: d('2026-11-30') },
  value: 12,
  source: 'client',
  sourceUrl: null,
  note: null,
  ...overrides,
});

const auditActions = (tenantId: TenantId) =>
  withClient(adminUrl, async (client) => {
    const result = await client.query<{ action: string; metadata: Record<string, unknown> }>(
      'SELECT action, metadata FROM core.audit_events WHERE tenant_id = $1 ORDER BY seq',
      [tenantId],
    );
    return result.rows;
  });

describe('reporting store (PostgreSQL)', () => {
  let db: Database;
  let store: ReturnType<typeof createReportingStore>;

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'reporting-tests',
      maxConnections: 4,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    store = createReportingStore({ db, ids, clock: { now: () => NOW } });
  });

  afterAll(async () => {
    await db.destroy();
  });

  describe('baselines', () => {
    it('saves a baseline with its figures and audits the capture', async () => {
      const ref = await newBrand();
      const saved = await store.saveBaseline(ref, baseline(), ACTOR);
      if (!saved.ok) throw saved.error;
      expect(saved.value).toMatchObject({
        marketingStart: '2026-12-14',
        windowDays: 28,
        window: { from: '2026-11-16', to: '2026-12-13' },
        status: 'current',
        capturedAt: NOW,
        capturedBy: ACTOR,
        note: 'ก่อนเริ่มแคมเปญแรก',
        supersededAt: null,
      });
      expect(saved.value.metrics).toEqual([
        {
          metric: 'gbp_rating',
          currency: null,
          status: 'not_tracked',
          value: null,
          coveredDays: null,
          observedOn: null,
        },
        {
          metric: 'line_friends',
          currency: null,
          status: 'measured',
          value: 240,
          coveredDays: null,
          observedOn: '2026-12-13',
        },
        {
          metric: 'revenue',
          currency: 'THB',
          status: 'partial',
          value: 120_000,
          coveredDays: 20,
          observedOn: null,
        },
        {
          metric: 'revenue',
          currency: 'USD',
          status: 'partial',
          value: 5_000,
          coveredDays: 20,
          observedOn: null,
        },
        {
          metric: 'sessions',
          currency: null,
          status: 'measured',
          value: 900,
          coveredDays: 28,
          observedOn: null,
        },
      ]);
      expect(await store.currentBaseline(ref)).toEqual(saved.value);
      expect(await auditActions(ref.tenantId)).toEqual([
        {
          action: 'reporting.baseline_captured',
          metadata: {
            baselineId: saved.value.id,
            marketingStart: '2026-12-14',
            windowDays: 28,
            replaced: null,
          },
        },
      ]);
      const chain = await withAccessScope(db, { tenantId: ref.tenantId }, (trx) =>
        verifyAuditChain(trx, ref.tenantId),
      );
      expect(chain).toMatchObject({ ok: true });
    });

    it('replaces the current baseline only with a reason, keeping the old one as history', async () => {
      const ref = await newBrand();
      const first = await store.saveBaseline(ref, baseline(), ACTOR);
      if (!first.ok) throw first.error;
      const again = await store.saveBaseline(ref, baseline(), ACTOR);
      expect(again.ok || again.error.code).toBe('CONFLICT');
      const replaced = await store.saveBaseline(
        ref,
        baseline({
          replaceReason: 'Search Console connected late',
          windowDays: 56,
          window: { from: d('2026-10-19'), to: d('2026-12-13') },
        }),
        ACTOR,
      );
      if (!replaced.ok) throw replaced.error;
      const history = await store.baselineHistory(ref, 10);
      expect(history.map((item) => [item.id, item.status, item.supersededReason])).toEqual([
        [replaced.value.id, 'current', null],
        [first.value.id, 'superseded', 'Search Console connected late'],
      ]);
      expect(history[1]?.supersededAt).toEqual(NOW);
      expect((await store.currentBaseline(ref))?.id).toBe(replaced.value.id);
      expect((await auditActions(ref.tenantId)).at(-1)?.metadata).toMatchObject({
        replaced: first.value.id,
        windowDays: 56,
      });
    });

    it('refuses a replace reason without a baseline, and an unknown brand', async () => {
      const ref = await newBrand();
      const nothing = await store.saveBaseline(ref, baseline({ replaceReason: 'why' }), ACTOR);
      expect(nothing.ok || nothing.error.code).toBe('VALIDATION_FAILED');
      const unknown = await store.saveBaseline(
        { ...ref, brandId: ids.next<'BrandId'>() },
        baseline(),
        ACTOR,
      );
      expect(unknown.ok || unknown.error.code).toBe('NOT_FOUND');
      expect(await store.currentBaseline(ref)).toBeNull();
      expect(await auditActions(ref.tenantId)).toEqual([]);
    });

    it('shows another tenant nothing', async () => {
      const mine = await newBrand();
      const theirs = await newBrand();
      await store.saveBaseline(mine, baseline(), ACTOR);
      expect(
        await store.currentBaseline({ tenantId: theirs.tenantId, brandId: mine.brandId }),
      ).toBeNull();
      expect(
        await store.baselineHistory({ tenantId: theirs.tenantId, brandId: mine.brandId }, 10),
      ).toEqual([]);
      const leaked = await store.saveBaseline(
        { tenantId: theirs.tenantId, brandId: mine.brandId },
        baseline(),
        ACTOR,
      );
      expect(leaked.ok || leaked.error.code).toBe('NOT_FOUND');
    });

    it('never changes frozen figures, and never deletes', async () => {
      const ref = await newBrand();
      const saved = await store.saveBaseline(ref, baseline(), ACTOR);
      if (!saved.ok) throw saved.error;
      const update = withAccessScope(db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .updateTable('reporting.baseline_metrics')
          .set({ value: 1 })
          .where('baseline_id', '=', saved.value.id)
          .execute(),
      );
      await expect(update).rejects.toThrow(/permission denied/);
      const moveWindow = withAccessScope(db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .updateTable('reporting.baselines')
          .set({ window_days: 90 })
          .where('id', '=', saved.value.id)
          .execute(),
      );
      await expect(moveWindow).rejects.toThrow(/permission denied/);
      const remove = withAccessScope(db, { tenantId: ref.tenantId }, (trx) =>
        trx.deleteFrom('reporting.baselines').where('id', '=', saved.value.id).execute(),
      );
      await expect(remove).rejects.toThrow(/permission denied/);
      await withClient(adminUrl, async (client) => {
        await expect(
          client.query('UPDATE reporting.baseline_metrics SET value = 1 WHERE baseline_id = $1', [
            saved.value.id,
          ]),
        ).rejects.toThrow();
      });
    });

    it('checks the window and the figure shapes in the database', async () => {
      const ref = await newBrand();
      const badWindow = await store
        .saveBaseline(
          ref,
          baseline({ window: { from: d('2026-11-15'), to: d('2026-12-13') } }),
          ACTOR,
        )
        .catch((e: unknown) => e);
      expect(String(badWindow)).toMatch(/baselines_window_matches/);
      const badShape = await store
        .saveBaseline(
          ref,
          baseline({
            metrics: [
              {
                metric: 'line_friends',
                currency: null,
                status: 'partial',
                value: 1,
                coveredDays: null,
                observedOn: d('2026-12-13'),
              },
            ],
          }),
          ACTOR,
        )
        .catch((e: unknown) => e);
      expect(String(badShape)).toMatch(/baseline_metrics_shape/);
    });
  });

  describe('observations', () => {
    it('records a count, corrects the same range in place and audits both', async () => {
      const ref = await newBrand();
      const first = await store.recordObservation(ref, observation(), ACTOR);
      if (!first.ok) throw first.error;
      expect(first.value).toMatchObject({
        corrected: false,
        view: {
          metric: 'inquiries',
          range: { from: '2026-11-01', to: '2026-11-30' },
          value: 12,
          source: 'client',
          recordedBy: ACTOR,
        },
      });
      const fixed = await store.recordObservation(
        ref,
        observation({ value: 14, note: 'นับ LINE ใหม่' }),
        ACTOR,
      );
      if (!fixed.ok) throw fixed.error;
      expect(fixed.value).toMatchObject({
        corrected: true,
        view: { id: first.value.view.id, value: 14, note: 'นับ LINE ใหม่' },
      });
      expect(
        (await auditActions(ref.tenantId)).map((row) => [
          row.action,
          row.metadata['value'],
          row.metadata['previousValue'],
        ]),
      ).toEqual([
        ['reporting.observation_recorded', 12, undefined],
        ['reporting.observation_corrected', 14, 12],
      ]);
    });

    it('refuses an overlapping count of the same metric, but not of another', async () => {
      const ref = await newBrand();
      await store.recordObservation(ref, observation(), ACTOR);
      const overlap = await store.recordObservation(
        ref,
        observation({ range: { from: d('2026-11-30'), to: d('2026-12-06') } }),
        ACTOR,
      );
      expect(overlap.ok || overlap.error.code).toBe('CONFLICT');
      const next = await store.recordObservation(
        ref,
        observation({ range: { from: d('2026-12-01'), to: d('2026-12-07') } }),
        ACTOR,
      );
      expect(next.ok).toBe(true);
      const friends = await store.recordObservation(
        ref,
        observation({
          metric: 'line_friends',
          range: { from: d('2026-11-15'), to: d('2026-11-15') },
          value: 200,
          source: 'platform_insights',
        }),
        ACTOR,
      );
      expect(friends.ok).toBe(true);
      const unknown = await store.recordObservation(
        { ...ref, brandId: ids.next<'BrandId'>() },
        observation(),
        ACTOR,
      );
      expect(unknown.ok || unknown.error.code).toBe('NOT_FOUND');
    });

    it('lists newest first with a keyset, by metric', async () => {
      const ref = await newBrand();
      for (const day of ['01', '02', '03']) {
        await store.recordObservation(
          ref,
          observation({
            metric: 'facebook_followers',
            range: { from: d(`2026-12-${day}`), to: d(`2026-12-${day}`) },
            value: Number(day),
          }),
          ACTOR,
        );
      }
      await store.recordObservation(ref, observation(), ACTOR);
      const page = await store.listObservations(ref, { metric: 'facebook_followers', limit: 2 });
      expect(page.map((row) => row.value)).toEqual([3, 2]);
      const rest = await store.listObservations(ref, {
        metric: 'facebook_followers',
        limit: 2,
        before: page[1]?.id,
      });
      expect(rest.map((row) => row.value)).toEqual([1]);
      expect((await store.listObservations(ref, { limit: 10 })).length).toBe(4);
      const other = await newBrand();
      expect(
        await store.listObservations(
          { tenantId: other.tenantId, brandId: ref.brandId },
          { limit: 10 },
        ),
      ).toEqual([]);
    });

    it('reads flows inside a range and levels inside a window', async () => {
      const ref = await newBrand();
      await store.recordObservation(
        ref,
        observation({ range: { from: d('2026-12-01'), to: d('2026-12-03') }, value: 2 }),
        ACTOR,
      );
      await store
        .recordObservation(
          ref,
          observation({ range: { from: d('2026-11-28'), to: d('2026-12-02') }, value: 9 }),
          ACTOR,
        )
        .catch(() => undefined);
      await store.recordObservation(
        ref,
        observation({ range: { from: d('2026-11-20'), to: d('2026-11-30') }, value: 9 }),
        ACTOR,
      );
      await store.recordObservation(
        ref,
        observation({
          metric: 'line_friends',
          range: { from: d('2026-12-05'), to: d('2026-12-05') },
          value: 300,
        }),
        ACTOR,
      );
      await store.recordObservation(
        ref,
        observation({
          metric: 'line_friends',
          range: { from: d('2026-10-01'), to: d('2026-10-01') },
          value: 100,
        }),
        ACTOR,
      );
      const facts = await store.manualFacts(
        ref,
        { from: d('2026-12-01'), to: d('2026-12-07') },
        { from: d('2026-11-02'), to: d('2026-12-07') },
      );
      expect(facts).toEqual({
        flows: [{ metric: 'inquiries', range: { from: '2026-12-01', to: '2026-12-03' }, value: 2 }],
        levels: [{ metric: 'line_friends', observedOn: '2026-12-05', value: 300 }],
      });
    });

    it('enforces the metric list, single-day levels and public-page links in the database', async () => {
      const ref = await newBrand();
      const insert = (values: Record<string, unknown>) =>
        withAccessScope(db, { tenantId: ref.tenantId }, (trx) =>
          trx
            .insertInto('reporting.metric_observations')
            .values({
              id: ids.next(),
              tenant_id: ref.tenantId,
              brand_id: ref.brandId,
              metric: 'line_friends',
              period_start: '2026-12-01',
              period_end: '2026-12-01',
              value: 1,
              source: 'team',
              recorded_by_type: 'user',
              recorded_by_id: 'u',
              ...values,
            })
            .execute(),
        );
      await expect(insert({ metric: 'sessions' })).rejects.toThrow(
        /metric_observations_metric_valid/,
      );
      await expect(insert({ period_end: '2026-12-02' })).rejects.toThrow(
        /metric_observations_period_valid/,
      );
      await expect(insert({ source: 'public_page' })).rejects.toThrow(
        /metric_observations_public_page_url/,
      );
      const theirs = await newBrand();
      await expect(
        insert({ tenant_id: theirs.tenantId, brand_id: theirs.brandId }),
      ).rejects.toThrow(/row-level security/);
    });
  });
});
