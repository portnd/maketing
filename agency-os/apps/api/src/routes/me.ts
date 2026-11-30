import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ROLES } from '../auth/permissions.js';
import { access, requirePrincipal } from '../http/access.js';
import type { IdentityDirectory } from '../ports.js';

const meResponse = z.object({
  userId: z.uuid(),
  memberships: z.array(
    z.object({ tenantId: z.uuid(), tenantName: z.string(), role: z.enum(ROLES) }),
  ),
});

export const meRoutes: FastifyPluginCallbackZod<{ identity: IdentityDirectory }> = (
  app,
  options,
  done,
) => {
  app.get(
    '/v1/me',
    {
      config: { access: access.authenticated() },
      schema: {
        summary: 'The signed-in user and the tenants they can access',
        tags: ['identity'],
        response: { 200: meResponse },
      },
    },
    async (request) => {
      const principal = requirePrincipal(request.principal);
      return {
        userId: principal.userId,
        memberships: await options.identity.listMemberships(principal.userId),
      };
    },
  );
  done();
};
