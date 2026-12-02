import type {
  AnomalyId,
  AnomalyService,
  AnomalyView,
  BrandId,
  ConnectionId,
  ConnectionsService,
  ConnectionView,
  MarketingDailyService,
  MetaAdsReportService,
  PageTwoReport,
  SeoReportsService,
  WeekPair,
  WeeklyReportService,
  WeeklySummary,
} from '@agency-os/analytics';
import { Secret } from '@agency-os/config';
import { map, ok } from '@agency-os/kernel';
import type {
  AnalyticsPort,
  AnomalyDto,
  ConnectionViewDto,
  MarketingDayDto,
  MetaAdsCampaignDayDto,
  PageTwoReportDto,
  TenantAccessScope,
  WeeklySummaryDto,
  WeekPairDto,
} from '../ports.js';

export function toConnectionDto(view: ConnectionView): ConnectionViewDto {
  return {
    id: view.id,
    brandId: view.brandId,
    provider: view.provider,
    externalAccount: view.externalAccount,
    status: view.status,
    historyStart: view.historyStart,
    ...(view.syncedThrough !== null && { syncedThrough: view.syncedThrough }),
    ...(view.lastSyncedAt !== null && { lastSyncedAt: view.lastSyncedAt.toISOString() }),
    ...(view.lastError !== null && { lastError: view.lastError }),
    createdAt: view.createdAt.toISOString(),
  };
}

export function toPageTwoReportDto(report: PageTwoReport): PageTwoReportDto {
  return {
    ...(report.window !== null && { window: report.window }),
    targetPosition: report.targetPosition,
    items: report.items.map((item) => ({
      query: item.query,
      page: item.page,
      clicks: item.clicks,
      impressions: item.impressions,
      ctr: item.ctr,
      position: item.position,
      potentialClicks: item.potentialClicks,
    })),
  };
}

function toPairDto(pair: WeekPair): WeekPairDto {
  return {
    thisWeek: pair.thisWeek,
    lastWeek: pair.lastWeek,
    ...(pair.changePct !== null && { changePct: pair.changePct }),
  };
}

export function toWeeklySummaryDto(summary: WeeklySummary): WeeklySummaryDto {
  return {
    week: summary.week,
    previousWeek: summary.previousWeek,
    averageWeeks: summary.averageWeeks,
    complete: summary.complete,
    metrics: summary.metrics.map((row) => ({
      metric: row.metric,
      ...(row.currency !== null && { currency: row.currency }),
      thisWeek: row.thisWeek,
      lastWeek: row.lastWeek,
      fourWeekAverage: row.fourWeekAverage,
      ...(row.changeVsLastWeekPct !== null && { changeVsLastWeekPct: row.changeVsLastWeekPct }),
      ...(row.changeVsAveragePct !== null && { changeVsAveragePct: row.changeVsAveragePct }),
    })),
    channels: summary.channels.map((row) => ({
      channel: row.channel,
      currency: row.currency,
      sessions: toPairDto(row.sessions),
      keyEvents: toPairDto(row.keyEvents),
      revenueMinor: toPairDto(row.revenueMinor),
    })),
    campaigns: summary.campaigns.map((row) => ({
      adAccount: row.adAccount,
      campaignId: row.campaignId,
      campaignName: row.campaignName,
      currency: row.currency,
      spendMinor: toPairDto(row.spendMinor),
      leads: toPairDto(row.leads),
      purchases: toPairDto(row.purchases),
    })),
    freshness: summary.freshness.map((source) => ({
      provider: source.provider,
      account: source.account,
      status: source.status,
      ...(source.syncedThrough !== null && { syncedThrough: source.syncedThrough }),
      ...(source.lastSyncedAt !== null && { lastSyncedAt: source.lastSyncedAt.toISOString() }),
      lagging: source.lagging,
    })),
  };
}

export function toAnomalyDto(view: AnomalyView): AnomalyDto {
  return {
    id: view.id,
    brandId: view.brandId,
    metric: view.metric,
    date: view.date,
    value: view.value,
    expected: view.expected,
    ...(view.deviationPct !== null && { deviationPct: view.deviationPct }),
    ...(view.zScore !== null && { zScore: view.zScore }),
    baselineSize: view.baselineSize,
    direction: view.direction,
    severity: view.severity,
    ...(view.currency !== null && { currency: view.currency }),
    status: view.status,
    ...(view.acknowledgedBy !== null && { acknowledgedBy: view.acknowledgedBy }),
    ...(view.acknowledgedAt !== null && { acknowledgedAt: view.acknowledgedAt.toISOString() }),
    detectedAt: view.createdAt.toISOString(),
  };
}

const actorOf = (scope: TenantAccessScope) => ({ type: 'user' as const, id: scope.userId });

/** The Reporting Engine's services (ADR 0033). */
export interface ReportingServices {
  readonly weekly: WeeklyReportService;
  readonly anomalies: AnomalyService;
}

/** Adapts the analytics module's connections and reports to the HTTP layer's port. */
export function createAnalyticsAdapter(
  service: ConnectionsService,
  reports: SeoReportsService,
  marketing: MarketingDailyService,
  metaAds: MetaAdsReportService,
  reporting: ReportingServices,
): AnalyticsPort {
  return {
    async listConnections(scope, brandId) {
      const views = await service.listConnections({
        tenantId: scope.tenantId,
        brandId: brandId as BrandId,
      });
      return ok(views.map(toConnectionDto));
    },
    async addConnection(scope, brandId, connection) {
      const result = await service.addConnection({
        tenantId: scope.tenantId,
        brandId: brandId as BrandId,
        provider: connection.provider,
        externalAccount: connection.externalAccount,
        actor: actorOf(scope),
        ...(connection.accessToken !== undefined && {
          accessToken: new Secret(connection.accessToken),
        }),
      });
      return map(result, toConnectionDto);
    },
    async setConnectionStatus(scope, brandId, connectionId, status) {
      const result = await service.setStatus({
        tenantId: scope.tenantId,
        brandId: brandId as BrandId,
        connectionId: connectionId as ConnectionId,
        status,
        actor: actorOf(scope),
      });
      return map(result, toConnectionDto);
    },
    async pageTwoKeywords(scope, brandId, options) {
      const result = await reports.pageTwoKeywords({
        tenantId: scope.tenantId,
        brandId: brandId as BrandId,
        ...options,
      });
      return map(result, toPageTwoReportDto);
    },
    async marketingDaily(scope, brandId, range) {
      const result = await marketing.marketingDaily({
        tenantId: scope.tenantId,
        brandId: brandId as BrandId,
        ...range,
      });
      return map(result, (days) =>
        days.map((day): MarketingDayDto => ({
          date: day.date,
          searchClicks: day.searchClicks,
          searchImpressions: day.searchImpressions,
          sessions: day.sessions,
          engagedSessions: day.engagedSessions,
          keyEvents: day.keyEvents,
          revenueMinor: day.revenueMinor,
          ...(day.currency !== null && { currency: day.currency }),
        })),
      );
    },
    async metaAdsDaily(scope, brandId, range) {
      const result = await metaAds.metaAdsDaily({
        tenantId: scope.tenantId,
        brandId: brandId as BrandId,
        ...range,
      });
      return map(result, (rows) =>
        rows.map((row): MetaAdsCampaignDayDto => ({
          date: row.date,
          adAccount: row.adAccount,
          campaignId: row.campaignId,
          campaignName: row.campaignName,
          impressions: row.impressions,
          clicks: row.clicks,
          spendMinor: row.spendMinor,
          currency: row.currency,
          leads: row.leads,
          purchases: row.purchases,
          purchaseValueMinor: row.purchaseValueMinor,
        })),
      );
    },
    async weeklySummary(scope, brandId, query) {
      const result = await reporting.weekly.weeklySummary({
        tenantId: scope.tenantId,
        brandId: brandId as BrandId,
        weekStart: query.weekStart,
      });
      return map(result, toWeeklySummaryDto);
    },
    async listAnomalies(scope, brandId, query) {
      const result = await reporting.anomalies.listAnomalies({
        tenantId: scope.tenantId,
        brandId: brandId as BrandId,
        limit: query.limit,
        ...(query.status !== undefined && { status: query.status }),
        ...(query.after !== undefined && { after: query.after as AnomalyId }),
      });
      return map(result, (page) => ({
        items: page.items.map(toAnomalyDto),
        ...(page.nextAfter !== undefined && { nextAfter: page.nextAfter }),
      }));
    },
    async acknowledgeAnomaly(scope, brandId, anomalyId) {
      const result = await reporting.anomalies.acknowledge({
        tenantId: scope.tenantId,
        brandId: brandId as BrandId,
        anomalyId: anomalyId as AnomalyId,
        userId: scope.userId,
      });
      return map(result, toAnomalyDto);
    },
  };
}
