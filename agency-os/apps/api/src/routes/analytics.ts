import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { access, requireTenantScope } from '../http/access.js';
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
          'Connect a Search Console or GA4 property; its backfill starts on the next hourly sync',
        tags: ['analytics'],
        params: brandParams,
        body: z.strictObject({
          provider: z.enum(['search_console', 'ga4']),
          externalAccount: z.string().min(1).max(500),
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

  done();
};
