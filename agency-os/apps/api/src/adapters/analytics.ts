import type {
  BrandId,
  ConnectionId,
  ConnectionsService,
  ConnectionView,
  PageTwoReport,
  SeoReportsService,
} from '@agency-os/analytics';
import { map, ok } from '@agency-os/kernel';
import type {
  AnalyticsPort,
  ConnectionViewDto,
  PageTwoReportDto,
  TenantAccessScope,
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

const actorOf = (scope: TenantAccessScope) => ({ type: 'user' as const, id: scope.userId });

/** Adapts the analytics module's connections and reports to the HTTP layer's port. */
export function createAnalyticsAdapter(
  service: ConnectionsService,
  reports: SeoReportsService,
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
  };
}
