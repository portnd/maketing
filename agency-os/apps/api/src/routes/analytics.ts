import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { access, requireTenantScope } from '../http/access.js';
import { MAX_META_ADS_ROWS, PAGE_TWO_LIMITS } from '@agency-os/analytics';
import type { AnalyticsPort } from '../ports.js';

const isoDate = z.iso.date();

const connectionView = z.object({
  id: z.uuid(),
  brandId: z.uuid(),
  provider: z.enum(['search_console', 'ga4', 'meta_ads']),
  externalAccount: z.string(),
  status: z.enum(['active', 'paused', 'needs_attention', 'revoked']),
  historyStart: isoDate,
  syncedThrough: isoDate.optional(),
  lastSyncedAt: z.iso.datetime().optional(),
  lastError: z.string().optional(),
  createdAt: z.iso.datetime(),
});

const brandParams = z.object({ tenantId: z.uuid(), brandId: z.uuid() });
const connectionParams = brandParams.extend({ connectionId: z.uuid() });

/**
 * Data connections of a brand (ADR 0028): which provider accounts sync into the analytics
 * warehouse, and how far they got. Syncing itself runs in the worker; these routes only manage
 * the connection records, and are tenant-scoped with RLS underneath.
 */
export const analyticsRoutes: FastifyPluginCallbackZod<{ analytics: AnalyticsPort }> = (
  app,
  options,
  done,
) => {
  const analytics = options.analytics;
  const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: Error }): T => {
    if (!result.ok) throw result.error;
    return result.value;
  };

  app.get(
    '/v1/tenants/:tenantId/brands/:brandId/connections',
    {
      config: { access: access.tenant('analytics.read') },
      schema: {
        summary: 'Data connections of a brand, oldest first, with their sync progress',
        tags: ['analytics'],
        params: brandParams,
        response: { 200: z.object({ items: z.array(connectionView) }) },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const items = unwrap(await analytics.listConnections(scope, request.params.brandId));
      return { items: [...items] };
    },
  );

  app.post(
    '/v1/tenants/:tenantId/brands/:brandId/connections',
    {
      config: { access: access.tenant('analytics.manage') },
      schema: {
        summary:
          'Connect a Search Console or GA4 property or a Meta ad account; its backfill starts on the next hourly sync',
        description:
          'Meta Ads needs `accessToken`, a System User token with ads_read. It is sealed into the ' +
          'vault in the same transaction and is never returned. Google sources take no token: ' +
          'they read as the agency service account.',
        tags: ['analytics'],
        params: brandParams,
        body: z.strictObject({
          provider: z.enum(['search_console', 'ga4', 'meta_ads']),
          externalAccount: z.string().min(1).max(500),
          accessToken: z.string().min(1).max(1024).optional(),
        }),
        response: { 201: connectionView },
      },
    },
    async (request, reply) => {
      const scope = requireTenantScope(request.principal);
      const connection = unwrap(
        await analytics.addConnection(scope, request.params.brandId, request.body),
      );
      return reply.code(201).send(connection);
    },
  );

  app.post(
    '/v1/tenants/:tenantId/brands/:brandId/connections/:connectionId/status',
    {
      config: { access: access.tenant('analytics.manage') },
      schema: {
        summary: 'Pause or resume a connection (resuming clears the last error)',
        tags: ['analytics'],
        params: connectionParams,
        body: z.strictObject({ status: z.enum(['active', 'paused']) }),
        response: { 200: connectionView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(
        await analytics.setConnectionStatus(
          scope,
          request.params.brandId,
          request.params.connectionId,
          request.body.status,
        ),
      );
    },
  );

  const bounded = (bounds: {
    readonly min: number;
    readonly max: number;
    readonly default: number;
  }) => z.coerce.number().int().min(bounds.min).max(bounds.max).default(bounds.default);

  app.get(
    '/v1/tenants/:tenantId/brands/:brandId/reports/seo-page-two',
    {
      config: { access: access.tenant('analytics.read') },
      schema: {
        summary:
          'Search terms on Google page two (average position 11–20), biggest estimated gain first',
        description:
          'Sums Search Console data over the last `days` synced days. `potentialClicks` estimates ' +
          'the extra clicks the period would have brought at `targetPosition`.',
        tags: ['analytics'],
        params: brandParams,
        querystring: z.strictObject({
          days: bounded(PAGE_TWO_LIMITS.days),
          minImpressions: bounded(PAGE_TWO_LIMITS.minImpressions),
          limit: bounded(PAGE_TWO_LIMITS.limit),
        }),
        response: {
          200: z.object({
            window: z.object({ start: isoDate, end: isoDate }).optional(),
            targetPosition: z.number().int(),
            items: z.array(
              z.object({
                query: z.string(),
                page: z.string(),
                clicks: z.number().int().nonnegative(),
                impressions: z.number().int().nonnegative(),
                ctr: z.number().min(0).max(1),
                position: z.number(),
                potentialClicks: z.number().int().nonnegative(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const report = unwrap(
        await analytics.pageTwoKeywords(scope, request.params.brandId, request.query),
      );
      return { ...report, items: [...report.items] };
    },
  );

  app.get(
    '/v1/tenants/:tenantId/brands/:brandId/reports/marketing-daily',
    {
      config: { access: access.tenant('analytics.read') },
      schema: {
        summary: 'Google Search and GA4 totals per day for a brand (at most 366 days)',
        description:
          'Only days with data are listed. `revenueMinor` is in the minor unit of `currency` ' +
          '(satang, cents); `currency` is absent on days with Search Console data only.',
        tags: ['analytics'],
        params: brandParams,
        querystring: z.strictObject({ from: isoDate, to: isoDate }),
        response: {
          200: z.object({
            items: z.array(
              z.object({
                date: isoDate,
                searchClicks: z.number().int().nonnegative(),
                searchImpressions: z.number().int().nonnegative(),
                sessions: z.number().int().nonnegative(),
                engagedSessions: z.number().int().nonnegative(),
                keyEvents: z.number().int().nonnegative(),
                revenueMinor: z.number().int(),
                currency: z.string().length(3).optional(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const items = unwrap(
        await analytics.marketingDaily(scope, request.params.brandId, request.query),
      );
      return { items: [...items] };
    },
  );

  app.get(
    '/v1/tenants/:tenantId/brands/:brandId/reports/meta-ads-daily',
    {
      config: { access: access.tenant('analytics.read') },
      schema: {
        summary: `Meta Ads campaigns per day for a brand (at most 366 days and ${String(MAX_META_ADS_ROWS)} rows)`,
        description:
          'One row per ad account, campaign and day with data, ordered by date then campaign ' +
          `name. At most ${String(MAX_META_ADS_ROWS)} rows: a response of exactly that many is ` +
          'cut off, so ask for a shorter range. `spendMinor` and `purchaseValueMinor` are in the ' +
          'minor unit of `currency` (satang, cents). Campaign names are typed by the client team.',
        tags: ['analytics'],
        params: brandParams,
        querystring: z.strictObject({ from: isoDate, to: isoDate }),
        response: {
          200: z.object({
            items: z.array(
              z.object({
                date: isoDate,
                adAccount: z.string(),
                campaignId: z.string(),
                campaignName: z.string(),
                impressions: z.number().int().nonnegative(),
                clicks: z.number().int().nonnegative(),
                spendMinor: z.number().int().nonnegative(),
                currency: z.string().length(3),
                leads: z.number().int().nonnegative(),
                purchases: z.number().int().nonnegative(),
                purchaseValueMinor: z.number().int().nonnegative(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const items = unwrap(
        await analytics.metaAdsDaily(scope, request.params.brandId, request.query),
      );
      return { items: [...items] };
    },
  );

  done();
};
