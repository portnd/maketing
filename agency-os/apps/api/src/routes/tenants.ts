import { AppError } from '@agency-os/kernel';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { access, requireTenantScope } from '../http/access.js';
import type { AuditVerifier, TenantReader } from '../ports.js';

const tenantParams = z.object({ tenantId: z.uuid() });

const tenantResponse = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  status: z.enum(['active', 'suspended', 'offboarded']),
});

const auditVerificationResponse = z.object({
  verified: z.boolean(),
  lastVerifiedSeq: z.string().regex(/^\d+$/),
  brokenAtSeq: z.string().regex(/^\d+$/).optional(),
  reason: z.string().optional(),
});

export const tenantRoutes: FastifyPluginCallbackZod<{
  tenants: TenantReader;
  audit: AuditVerifier;
}> = (app, options, done) => {
  app.get(
    '/v1/tenants/:tenantId',
    {
      config: { access: access.tenant('tenant.read') },
      schema: {
        summary: 'A tenant the caller is a member of',
        tags: ['tenancy'],
        params: tenantParams,
        response: { 200: tenantResponse },
      },
    },
    async (request) => {
      const tenant = await options.tenants.getTenant(requireTenantScope(request.principal));
      if (!tenant) throw new AppError('NOT_FOUND', 'Tenant not found');
      return tenant;
    },
  );

  app.get(
    '/v1/tenants/:tenantId/audit/verification',
    {
      config: { access: access.tenant('audit.verify') },
      schema: {
        summary: "Re-verify the tenant's tamper-evident audit chain",
        tags: ['audit'],
        params: tenantParams,
        response: { 200: auditVerificationResponse },
      },
    },
    (request) => options.audit.verify(requireTenantScope(request.principal)),
  );
  done();
};
