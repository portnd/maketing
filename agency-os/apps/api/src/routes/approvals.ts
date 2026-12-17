import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { CONTENT_REVIEW_KIND } from '@agency-os/content';
import { access, requireContentScope, requireTenantScope } from '../http/access.js';
import { decodeCursor, encodeCursor } from '../http/cursor.js';
import type { ApprovalsPort } from '../ports.js';

const approvalView = z.object({
  id: z.uuid(),
  kind: z.string(),
  subject: z.object({ type: z.string(), id: z.string() }),
  status: z.enum(['pending', 'approved', 'rejected', 'expired', 'cancelled']),
  requestedBy: z.object({ type: z.enum(['user', 'agent', 'system']), id: z.string() }),
  payload: z.record(z.string(), z.unknown()),
  expiresAt: z.iso.datetime().optional(),
  decision: z
    .object({ by: z.uuid(), at: z.iso.datetime(), note: z.string().optional() })
    .optional(),
  createdAt: z.iso.datetime(),
});

const tenantParams = z.object({ tenantId: z.uuid() });

export const approvalRoutes: FastifyPluginCallbackZod<{ approvals: ApprovalsPort }> = (
  app,
  options,
  done,
) => {
  app.get(
    '/v1/tenants/:tenantId/approvals',
    {
      config: { access: access.tenant('approval.read') },
      schema: {
        summary: 'Pending approval requests, oldest first',
        description:
          'Client roles do not get `content.review` requests: one opens before the team has let ' +
          'the client see the item. Their content list shows what waits for them.',
        tags: ['approvals'],
        params: tenantParams,
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(100).default(20),
          cursor: z.string().max(256).optional(),
        }),
        response: {
          200: z.object({ items: z.array(approvalView), nextCursor: z.string().optional() }),
        },
      },
    },
    async (request) => {
      const after =
        request.query.cursor === undefined ? undefined : decodeCursor(request.query.cursor);
      if (after && !after.ok) throw after.error;
      const { side, ...scope } = requireContentScope(request.principal);
      const page = await options.approvals.listPending(scope, {
        limit: request.query.limit,
        ...(side === 'client' && { hiddenKinds: [CONTENT_REVIEW_KIND] }),
        ...(after?.ok && { after: after.value }),
      });
      return {
        items: [...page.items],
        ...(page.next && { nextCursor: encodeCursor(page.next) }),
      };
    },
  );

  app.post(
    '/v1/tenants/:tenantId/approvals/:approvalId/decision',
    {
      config: { access: access.tenant('approval.decide') },
      schema: {
        summary: 'Approve or reject a pending request (exactly once)',
        tags: ['approvals'],
        params: z.object({ tenantId: z.uuid(), approvalId: z.uuid() }),
        body: z.strictObject({
          decision: z.enum(['approve', 'reject']),
          note: z.string().max(2_000).optional(),
        }),
        response: { 200: approvalView },
      },
    },
    async (request) => {
      const result = await options.approvals.decide(requireTenantScope(request.principal), {
        approvalId: request.params.approvalId.toLowerCase(),
        decision: request.body.decision,
        ...(request.body.note !== undefined && { note: request.body.note }),
      });
      if (!result.ok) throw result.error;
      return result.value;
    },
  );

  done();
};
