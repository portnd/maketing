import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { access } from '../http/access.js';
import type { ReadinessProbe } from '../ports.js';

const status = z.object({ status: z.enum(['ok', 'unavailable']) });

/** Load-balancer probes: public, not rate limited, not in the public API document. */
export const healthRoutes: FastifyPluginCallbackZod<{ readiness: ReadinessProbe }> = (
  app,
  options,
  done,
) => {
  app.get(
    '/health/live',
    {
      config: { access: access.public(), rateLimit: false },
      schema: { hide: true, response: { 200: status } },
    },
    () => ({ status: 'ok' as const }),
  );

  app.get(
    '/health/ready',
    {
      config: { access: access.public(), rateLimit: false },
      schema: { hide: true, response: { 200: status, 503: status } },
    },
    async (_request, reply) => {
      const ready = await options.readiness.isReady();
      return ready
        ? { status: 'ok' as const }
        : reply.code(503).send({ status: 'unavailable' as const });
    },
  );
  done();
};
