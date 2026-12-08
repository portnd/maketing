import { withAccessScope, type Database, type ScopedTransaction } from '@agency-os/db';
import type { IdGenerator, TenantId } from '@agency-os/kernel';
import { sql } from 'kysely';
import type { AnalyticsStore, WindowOutcome } from '../application/ports.js';
import type { DateWindow } from '../domain/sync-plan.js';
import type {
  BrandId,
  Connection,
  ConnectionId,
  ConnectionRef,
  ConnectionStatus,
  Provider,
} from '../domain/connection.js';
import type { LocalDate } from '../domain/local-date.js';

/** 11 parameters a row; well under PostgreSQL's 65,535 parameters per statement. */
const INSERT_BATCH = 1_000;

/**
 * The analytics store on PostgreSQL.
 * - `app` connects as agency_app: every read and write runs in the tenant's scope (RLS).
 * - `scheduler` connects as the worker's system role, which may only see which active
 *   connections are due (four columns, ADR 0028 migration notes).
 *
 * Dates are read as `YYYY-MM-DD` text so no time zone can shift a day.
 */
export function createAnalyticsStore(deps: {
  readonly app: Database;
  readonly scheduler: Database;
  readonly ids: IdGenerator;
}): AnalyticsStore {
  const scoped = <T>(tenantId: TenantId, fn: Parameters<typeof withAccessScope<T>>[2]) =>
    withAccessScope(deps.app, { tenantId }, fn);

  const inWindow = (window: DateWindow) =>
    sql<boolean>`date BETWEEN ${window.start}::date AND ${window.end}::date`;

  /**
   * One window, atomically: the provider's facts replace the window (rows a provider revised
   * away must not linger), a succeeded run is recorded, `synced_through` moves forward to the
   * window's end (never backwards: re-pulled windows are older) and the last error clears.
   */
  async function commitWindow(
    ref: ConnectionRef,
    outcome: WindowOutcome,
    rows: number,
    writeFacts: (trx: ScopedTransaction, runId: string) => Promise<void>,
  ): Promise<void> {
    await scoped(ref.tenantId, async (trx) => {
      const runId = deps.ids.next<'SyncRunId'>();
      await writeFacts(trx, runId);
      await trx
        .insertInto('analytics.sync_runs')
        .values({
          id: runId,
          tenant_id: ref.tenantId,
          connection_id: ref.connectionId,
          window_start: outcome.window.start,
          window_end: outcome.window.end,
          status: 'succeeded',
          rows_written: rows,
          workflow_id: outcome.workflowId,
          started_at: outcome.startedAt,
          finished_at: outcome.finishedAt,
        })
        .execute();
      await trx
        .updateTable('analytics.connections')
        .set({
          synced_through: sql`GREATEST(COALESCE(synced_through, ${outcome.window.end}::date), ${outcome.window.end}::date)`,
          last_synced_at: outcome.finishedAt,
          last_error: null,
          ...(rows > 0 && { data_seen_at: sql`COALESCE(data_seen_at, ${outcome.finishedAt})` }),
        })
        .where('tenant_id', '=', ref.tenantId)
        .where('id', '=', ref.connectionId)
        .execute();
    });
  }

  return {
    async loadConnection(ref) {
      const row = await scoped(ref.tenantId, (trx) =>
        trx
          .selectFrom('analytics.connections')
          .select([
            'id',
            'brand_id',
            'provider',
            'external_account',
            'status',
            sql<string>`history_start::text`.as('history_start'),
            sql<string | null>`synced_through::text`.as('synced_through'),
            sql<boolean>`data_seen_at IS NOT NULL`.as('has_data'),
            'credential_id',
          ])
          .where('tenant_id', '=', ref.tenantId)
          .where('id', '=', ref.connectionId)
          .executeTakeFirst(),
      );
      if (row === undefined) return undefined;
      const connection: Connection = {
        id: row.id as ConnectionId,
        tenantId: ref.tenantId,
        brandId: row.brand_id as BrandId,
        provider: row.provider as Provider,
        externalAccount: row.external_account,
        status: row.status as ConnectionStatus,
        historyStart: row.history_start as LocalDate,
        syncedThrough: row.synced_through as LocalDate | null,
        hasData: row.has_data,
        credentialId: row.credential_id,
      };
      return connection;
    },

    async restartBackfill(ref) {
      const result = await scoped(ref.tenantId, (trx) =>
        trx
          .updateTable('analytics.connections')
          .set({ synced_through: null })
          .where('tenant_id', '=', ref.tenantId)
          .where('id', '=', ref.connectionId)
          .where('data_seen_at', 'is', null)
          .where('synced_through', 'is not', null)
          .executeTakeFirst(),
      );
      return result.numUpdatedRows > 0n;
    },

    async commitSearchConsoleWindow(ref, outcome) {
      const rows = outcome.facts.length + outcome.totals.length;
      await commitWindow(ref, outcome, rows, async (trx, runId) => {
        await trx
          .deleteFrom('analytics.search_console_daily')
          .where('tenant_id', '=', ref.tenantId)
          .where('connection_id', '=', ref.connectionId)
          .where(inWindow(outcome.window))
          .execute();
        for (let offset = 0; offset < outcome.facts.length; offset += INSERT_BATCH) {
          await trx
            .insertInto('analytics.search_console_daily')
            .values(
              outcome.facts.slice(offset, offset + INSERT_BATCH).map((fact) => ({
                tenant_id: ref.tenantId,
                connection_id: ref.connectionId,
                date: fact.date,
                page: fact.page,
                query: fact.query,
                country: fact.country,
                device: fact.device,
                clicks: fact.clicks,
                impressions: fact.impressions,
                position: fact.position,
                sync_run_id: runId,
              })),
            )
            .execute();
        }
        await trx
          .deleteFrom('analytics.search_console_site_daily')
          .where('tenant_id', '=', ref.tenantId)
          .where('connection_id', '=', ref.connectionId)
          .where(inWindow(outcome.window))
          .execute();
        if (outcome.totals.length > 0) {
          // A window has at most chunkDays totals: one statement.
          await trx
            .insertInto('analytics.search_console_site_daily')
            .values(
              outcome.totals.map((total) => ({
                tenant_id: ref.tenantId,
                connection_id: ref.connectionId,
                date: total.date,
                clicks: total.clicks,
                impressions: total.impressions,
                position: total.position,
                sync_run_id: runId,
              })),
            )
            .execute();
        }
      });
    },

    async commitMetaAdsWindow(ref, outcome) {
      await commitWindow(ref, outcome, outcome.facts.length, async (trx, runId) => {
        await trx
          .deleteFrom('analytics.meta_ads_daily')
          .where('tenant_id', '=', ref.tenantId)
          .where('connection_id', '=', ref.connectionId)
          .where(inWindow(outcome.window))
          .execute();
        for (let offset = 0; offset < outcome.facts.length; offset += INSERT_BATCH) {
          await trx
            .insertInto('analytics.meta_ads_daily')
            .values(
              outcome.facts.slice(offset, offset + INSERT_BATCH).map((fact) => ({
                tenant_id: ref.tenantId,
                connection_id: ref.connectionId,
                date: fact.date,
                campaign_id: fact.campaignId,
                campaign_name: fact.campaignName,
                impressions: fact.impressions,
                clicks: fact.clicks,
                spend_minor: fact.spendMinor,
                currency: fact.currency,
                leads: fact.leads,
                purchases: fact.purchases,
                purchase_value_minor: fact.purchaseValueMinor,
                sync_run_id: runId,
              })),
            )
            .execute();
        }
      });
    },

    async commitGa4Window(ref, outcome) {
      await commitWindow(ref, outcome, outcome.facts.length, async (trx, runId) => {
        await trx
          .deleteFrom('analytics.ga4_daily')
          .where('tenant_id', '=', ref.tenantId)
          .where('connection_id', '=', ref.connectionId)
          .where(inWindow(outcome.window))
          .execute();
        for (let offset = 0; offset < outcome.facts.length; offset += INSERT_BATCH) {
          await trx
            .insertInto('analytics.ga4_daily')
            .values(
              outcome.facts.slice(offset, offset + INSERT_BATCH).map((fact) => ({
                tenant_id: ref.tenantId,
                connection_id: ref.connectionId,
                date: fact.date,
                channel_group: fact.channelGroup,
                source: fact.source,
                medium: fact.medium,
                campaign: fact.campaign,
                landing_page: fact.landingPage,
                device: fact.device,
                sessions: fact.sessions,
                total_users: fact.totalUsers,
                new_users: fact.newUsers,
                engaged_sessions: fact.engagedSessions,
                key_events: fact.keyEvents,
                revenue_minor: fact.revenueMinor,
                currency: fact.currency,
                sync_run_id: runId,
              })),
            )
            .execute();
        }
      });
    },

    async recordFailedRun(ref, outcome) {
      await scoped(ref.tenantId, async (trx) => {
        await trx
          .insertInto('analytics.sync_runs')
          .values({
            id: deps.ids.next<'SyncRunId'>(),
            tenant_id: ref.tenantId,
            connection_id: ref.connectionId,
            window_start: outcome.window.start,
            window_end: outcome.window.end,
            status: 'failed',
            rows_written: 0,
            error: outcome.error,
            workflow_id: outcome.workflowId,
            started_at: outcome.startedAt,
            finished_at: outcome.finishedAt,
          })
          .execute();
        await trx
          .updateTable('analytics.connections')
          .set({
            last_error: outcome.error,
            // Only an active connection moves to needs_attention; a paused one stays paused.
            status: outcome.needsAttention
              ? sql<string>`CASE WHEN status = 'active' THEN 'needs_attention' ELSE status END`
              : sql<string>`status`,
          })
          .where('tenant_id', '=', ref.tenantId)
          .where('id', '=', ref.connectionId)
          .execute();
      });
    },

    async listDueConnections(input) {
      const rows = await deps.scheduler
        .selectFrom('analytics.connections')
        .select(['tenant_id', 'id'])
        .where('status', '=', 'active')
        .where((eb) =>
          eb.or([eb('last_synced_at', 'is', null), eb('last_synced_at', '<', input.syncedBefore)]),
        )
        .orderBy(sql`last_synced_at NULLS FIRST`)
        .limit(input.limit)
        .execute();
      return rows.map((row): ConnectionRef => ({
        tenantId: row.tenant_id as TenantId,
        connectionId: row.id as ConnectionId,
      }));
    },
  };
}
