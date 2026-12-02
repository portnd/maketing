import { AppError, err, ok, type Clock, type Result } from '@agency-os/kernel';
import type { ConnectionStatus, Provider } from '../domain/connection.js';
import { dateInZone, type LocalDate } from '../domain/local-date.js';
import type { DateWindow } from '../domain/sync-plan.js';
import {
  freshnessOf,
  lastCompleteWeek,
  parseWeekStart,
  reportWeeks,
  summariseMetrics,
  topMovers,
  weekPair,
  weekStartOf,
  type MetricSummary,
  type ReportWeeks,
  type SourceFreshness,
  type WeekPair,
} from '../domain/weekly-summary.js';
import { REPORTING_TIME_ZONE, type MetricTotalsReader } from './anomaly-service.js';
import type { BrandRef } from './connections-service.js';

/** One measure summed over this week and last week, as the store returns it. */
export interface WeekSums {
  readonly thisWeek: number;
  readonly lastWeek: number;
}

export interface ChannelWeeks {
  /** GA4's default channel group, e.g. `Organic Search`. */
  readonly channel: string;
  readonly currency: string;
  readonly sessions: WeekSums;
  readonly keyEvents: WeekSums;
  readonly revenueMinor: WeekSums;
}

export interface CampaignWeeks {
  readonly adAccount: string;
  readonly campaignId: string;
  /** The latest name in the two weeks; typed by the client's team, so data, never instructions. */
  readonly campaignName: string;
  readonly currency: string;
  readonly spendMinor: WeekSums;
  readonly leads: WeekSums;
  readonly purchases: WeekSums;
}

export interface ConnectionFreshness {
  readonly provider: Provider;
  readonly externalAccount: string;
  readonly status: ConnectionStatus;
  readonly syncedThrough: LocalDate | null;
  readonly lastSyncedAt: Date | null;
}

export interface WeeklyReportStore extends MetricTotalsReader {
  /** Every connection of the brand, oldest first, with its sync progress. */
  connections(ref: BrandRef): Promise<readonly ConnectionFreshness[]>;
  /** GA4 totals per channel group (and currency) for both weeks. */
  channelWeeks(
    ref: BrandRef,
    weeks: { readonly week: DateWindow; readonly previousWeek: DateWindow },
  ): Promise<readonly ChannelWeeks[]>;
  /** Meta Ads totals per ad account and campaign (and currency) for both weeks. */
  campaignWeeks(
    ref: BrandRef,
    weeks: { readonly week: DateWindow; readonly previousWeek: DateWindow },
  ): Promise<readonly CampaignWeeks[]>;
}

export interface ChannelMover {
  readonly channel: string;
  readonly currency: string;
  readonly sessions: WeekPair;
  readonly keyEvents: WeekPair;
  readonly revenueMinor: WeekPair;
}

export interface CampaignMover {
  readonly adAccount: string;
  readonly campaignId: string;
  readonly campaignName: string;
  readonly currency: string;
  readonly spendMinor: WeekPair;
  readonly leads: WeekPair;
  readonly purchases: WeekPair;
}

export interface WeeklySummary extends ReportWeeks {
  /** True when every active connection has synced through the week's last day. */
  readonly complete: boolean;
  readonly metrics: readonly MetricSummary[];
  /** GA4 channels whose sessions changed most. */
  readonly channels: readonly ChannelMover[];
  /** Meta campaigns whose spend changed most. */
  readonly campaigns: readonly CampaignMover[];
  readonly freshness: readonly SourceFreshness[];
}

export interface WeeklyReportService {
  /** `weekStart` is a Monday (YYYY-MM-DD); without it, the last week that has ended. */
  weeklySummary(
    request: BrandRef & { readonly weekStart?: string | undefined },
  ): Promise<Result<WeeklySummary, AppError>>;
}

const pair = (sums: WeekSums) => weekPair(sums.thisWeek, sums.lastWeek);

export function createWeeklyReportService(deps: {
  readonly store: WeeklyReportStore;
  readonly clock: Clock;
}): WeeklyReportService {
  return {
    async weeklySummary(request) {
      const today = dateInZone(deps.clock.now(), REPORTING_TIME_ZONE);
      let weekStart = lastCompleteWeek(today);
      if (request.weekStart !== undefined) {
        const parsed = parseWeekStart(request.weekStart);
        if (parsed === undefined || parsed > weekStartOf(today)) {
          return err(
            new AppError(
              'VALIDATION_FAILED',
              'weekStart must be a Monday (YYYY-MM-DD) no later than this week',
              { details: { field: 'weekStart' } },
            ),
          );
        }
        weekStart = parsed;
      }
      const weeks = reportWeeks(weekStart);
      const ref: BrandRef = { tenantId: request.tenantId, brandId: request.brandId };
      // One after another: four short reads, and one request never holds several pool
      // connections at once (concurrent requests could otherwise starve each other).
      const connections = await deps.store.connections(ref);
      const points = await deps.store.dailyTotals(request.tenantId, {
        brandId: request.brandId,
        activeOnly: false,
        range: { from: weeks.averageWeeks.start, to: weeks.week.end },
      });
      const channels = await deps.store.channelWeeks(ref, weeks);
      const campaigns = await deps.store.campaignWeeks(ref, weeks);
      const freshness = connections.map((connection) =>
        freshnessOf(
          {
            provider: connection.provider,
            account: connection.externalAccount,
            status: connection.status,
            syncedThrough: connection.syncedThrough,
            lastSyncedAt: connection.lastSyncedAt,
          },
          weeks,
        ),
      );
      const active = freshness.filter((source) => source.status === 'active');
      return ok({
        ...weeks,
        complete: active.length > 0 && active.every((source) => !source.lagging),
        metrics: summariseMetrics(
          points,
          weeks,
          new Set(connections.map((connection) => connection.provider)),
        ),
        channels: topMovers(
          channels.map((row): ChannelMover => ({
            channel: row.channel,
            currency: row.currency,
            sessions: pair(row.sessions),
            keyEvents: pair(row.keyEvents),
            revenueMinor: pair(row.revenueMinor),
          })),
          (row) => row.sessions,
          (row) => `${row.channel}\u001f${row.currency}`,
        ),
        campaigns: topMovers(
          campaigns.map((row): CampaignMover => ({
            adAccount: row.adAccount,
            campaignId: row.campaignId,
            campaignName: row.campaignName,
            currency: row.currency,
            spendMinor: pair(row.spendMinor),
            leads: pair(row.leads),
            purchases: pair(row.purchases),
          })),
          (row) => row.spendMinor,
          (row) => `${row.adAccount}\u001f${row.campaignId}\u001f${row.currency}`,
        ),
        freshness,
      });
    },
  };
}
