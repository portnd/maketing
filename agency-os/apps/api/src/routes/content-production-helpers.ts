import { normalizeIP } from '@fastify/rate-limit';
import {
  DEFAULT_HELPER_HOLD_MS,
  DEFAULT_HELPER_INTERVAL_MS,
  HELPER_QUIET_MS,
  MAX_HELPER_DISK_GB,
  MAX_HELPER_NAME_CHARS,
  MAX_HELPER_RUNNING,
  MAX_PRODUCTION_ATTEMPTS,
  PRODUCTION_KINDS,
} from '@agency-os/content';
import { AppError, type Result } from '@agency-os/kernel';
import type { FastifyRequest, preValidationHookHandler } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { access, requireTenantScope } from '../http/access.js';
import type { ContentProductionHelperPort, HelperCaller } from '../ports.js';

/** Per-route limits on the helper's routes: per helper, or per address for a key nobody knows. */
export interface ProductionHelperRouteLimits {
  readonly callsPerMinute: number;
  /** Progress calls: a helper says so about each running job once a minute, two jobs at most. */
  readonly progressPerMinute: number;
}

export const DEFAULT_PRODUCTION_HELPER_LIMITS: ProductionHelperRouteLimits = {
  callsPerMinute: 10,
  progressPerMinute: 20,
};

/** How long a helper's question is held, and how often the queue is looked at meanwhile. */
export interface ProductionHelperWait {
  readonly holdMs: number;
  readonly intervalMs: number;
}

export const DEFAULT_PRODUCTION_HELPER_WAIT: ProductionHelperWait = {
  holdMs: DEFAULT_HELPER_HOLD_MS,
  intervalMs: DEFAULT_HELPER_INTERVAL_MS,
};

/** Room past the hold before an idle socket is given up (Fastify's connectionTimeout is 10 s). */
const SOCKET_GRACE_MS = 15_000;

const HELPER_AUTHORIZATION = /^Helper ([A-Za-z0-9_-]{43})$/;

const tenantParams = z.object({ tenantId: z.uuid() });

const helperView = z.object({
  id: z.uuid(),
  name: z.string(),
  createdAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime().optional().describe('Missing until the computer first asked'),
  online: z.boolean().describe('Asked within the last 45 seconds'),
});

const waitingJob = z.object({
  id: z.uuid(),
  kind: z.enum(PRODUCTION_KINDS),
  brandId: z.uuid(),
  itemId: z.uuid().optional().describe('Missing on an order for ideas'),
  attempt: z
    .number()
    .int()
    .min(1)
    .describe('The hand-out number the next worker gets; send it back with progress'),
});

declare module 'fastify' {
  interface FastifyRequest {
    /** Set on the helper's routes only: the helper its key belongs to, or null for no known key. */
    productionHelper: HelperCaller | null | undefined;
  }
}

/** A real socket only: a request injected in a test has none to keep open. */
function keepOpen(socket: { setTimeout?: (ms: number) => unknown }, ms: number): void {
  socket.setTimeout?.(ms);
}

/** The same answer for a missing, malformed, unknown or revoked key. */
const unknownHelper = () => new AppError('UNAUTHENTICATED', 'Unknown production helper');

/** The preValidation hook guarantees a helper on the helper's routes; anything else is a bug. */
function requireHelper(request: FastifyRequest): HelperCaller {
  const caller = request.productionHelper;
  if (!caller) throw new Error('Helper route reached without a production helper');
  return caller;
}

/** After the limiter, before the body: a caller without a key learns nothing else. */
const onlyHelpers: preValidationHookHandler = (request, _reply, next) => {
  if (request.productionHelper) next();
  else next(unknownHelper());
};

/**
 * The rate-limit key of a helper's route: a known helper has a budget of its own, and every
 * unknown key shares its address's. Runs after the key was looked up (the route's own hook first).
 */
const helperLimitKey = (route: string) => (request: FastifyRequest) =>
  request.productionHelper
    ? `${route}:${request.productionHelper.helperId}`
    : `${route}-ip:${normalizeIP(request.ip)}`;

/**
 * The computers that start Claude as soon as an order waits (ADR 0066). The system still never
 * calls Claude: a helper holds a question open, is answered when an order waits, and starts
 * Claude, which takes the order under a person's own login. While Claude runs, the helper may
 * say so about that order (20 Dec 2026 amendment). A helper's key can do nothing else.
 */
export const contentProductionHelperRoutes: FastifyPluginCallbackZod<{
  helpers: ContentProductionHelperPort;
  limits: ProductionHelperRouteLimits;
  wait: ProductionHelperWait;
}> = (app, options, done) => {
  const { helpers, limits, wait } = options;
  const base = '/v1/tenants/:tenantId/content/production';
  const unwrap = <T>(result: Result<T, AppError>): T => {
    if (!result.ok) throw result.error;
    return result.value;
  };

  app.decorateRequest('productionHelper', undefined);

  /** Looks the key up; the limiter and `onlyHelpers` act on what it found. */
  const findHelper = async (request: FastifyRequest) => {
    const token = HELPER_AUTHORIZATION.exec(request.headers.authorization ?? '')?.[1];
    // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- checks the regex group is absent, compares no secret; the key is looked up by its hash
    if (token === undefined) {
      request.productionHelper = null;
      return;
    }
    const caller = await helpers.authenticate(token);
    request.productionHelper = caller.ok ? caller.value : null;
  };

  app.post(
    `${base}/helpers`,
    {
      // Connecting a computer to the workshop: the Creative Director side, never a client.
      config: { access: access.tenant('content.review') },
      schema: {
        summary: 'Connect a computer that starts Claude when an order waits',
        description:
          'Answers with the key once: it is never shown again. The key only waits for orders ' +
          '(POST /v1/public/production-helper/wait) and says that Claude still runs on one ' +
          '(POST /v1/public/production-helper/jobs/{jobId}/progress). 409 `too_many_helpers` at ' +
          'ten connected.',
        tags: ['content'],
        params: tenantParams,
        body: z.strictObject({ name: z.string().min(1).max(MAX_HELPER_NAME_CHARS) }),
        response: {
          201: z.object({
            id: z.uuid(),
            name: z.string(),
            token: z.string().describe('Send as `Authorization: Helper <token>`; shown only here'),
          }),
        },
      },
    },
    async (request, reply) => {
      const connected = unwrap(
        await helpers.connect(requireTenantScope(request.principal), request.body.name),
      );
      return reply.code(201).send(connected);
    },
  );

  app.get(
    `${base}/helpers`,
    {
      config: { access: access.tenant('content.review') },
      schema: {
        summary: "The workspace's connected computers",
        description: 'First connected first; revoked ones are left out.',
        tags: ['content'],
        params: tenantParams,
        response: { 200: z.object({ helpers: z.array(helperView) }) },
      },
    },
    async (request) => ({
      helpers: unwrap(await helpers.list(requireTenantScope(request.principal))),
    }),
  );

  app.delete(
    `${base}/helpers/:helperId`,
    {
      config: { access: access.tenant('content.review') },
      schema: {
        summary: 'Disconnect a computer: its key stops working at once',
        description: 'Disconnecting one twice is fine; 404 for a computer the workspace never had.',
        tags: ['content'],
        params: tenantParams.extend({ helperId: z.uuid() }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      unwrap(await helpers.revoke(requireTenantScope(request.principal), request.params.helperId));
      return reply.code(204).send(null);
    },
  );

  app.get(
    `${base}/helper`,
    {
      config: { access: access.tenant('content.draft.read') },
      schema: {
        summary: 'Whether a computer that starts Claude is on, and how it is',
        description:
          'Online when a connected computer asked within the last 45 seconds. `lastSeenAt`, ' +
          '`diskFreeGb` and `running` are what the one that asked last said; missing when none ' +
          'ever asked. `waitingJobIds` are the orders a worker could take now, oldest first.',
        tags: ['content'],
        params: tenantParams,
        response: {
          200: z.object({
            online: z.boolean(),
            lastSeenAt: z.iso.datetime().optional(),
            diskFreeGb: z.number().optional(),
            running: z.number().int().optional().describe('Claude runs going on that computer'),
            waitingJobIds: z.array(z.uuid()),
          }),
        },
      },
    },
    async (request) => unwrap(await helpers.presence(requireTenantScope(request.principal))),
  );

  app.post(
    '/v1/public/production-helper/wait',
    {
      config: {
        access: access.public(),
        rateLimit: {
          max: limits.callsPerMinute,
          timeWindow: 60_000,
          keyGenerator: helperLimitKey('production-helper'),
        },
      },
      onRequest: findHelper,
      preValidation: onlyHelpers,
      schema: {
        summary: 'Wait for a production order, as a connected computer',
        description:
          'Send `Authorization: Helper <key>` from POST …/content/production/helpers; any other, ' +
          'unknown or revoked key is 401 with nothing more. Records the report at once, then ' +
          'answers as soon as an order waits (queued, or taken by a worker that went silent), ' +
          'oldest first, at most five. Otherwise the question is held up to 25 seconds and ' +
          'answered with no jobs. Start one Claude run per answer and ask again; at most ten ' +
          'questions a minute.',
        tags: ['content'],
        security: [],
        body: z.strictObject({
          running: z.number().int().min(0).max(MAX_HELPER_RUNNING),
          diskFreeGb: z.number().min(0).max(MAX_HELPER_DISK_GB),
        }),
        response: { 200: z.object({ jobs: z.array(waitingJob) }) },
      },
    },
    async (request, reply) => {
      const caller = requireHelper(request);
      // The response closing before it was sent means the helper went away: stop looking.
      const leaving = new AbortController();
      const leave = () => {
        if (!reply.raw.writableFinished) leaving.abort();
      };
      reply.raw.on('close', leave);
      // A held question is quiet for longer than the server's idle timeout.
      keepOpen(request.raw.socket, wait.holdMs + SOCKET_GRACE_MS);
      try {
        const jobs = unwrap(
          await helpers.wait(caller, request.body, { signal: leaving.signal, ...wait }),
        );
        return { jobs };
      } finally {
        reply.raw.off('close', leave);
      }
    },
  );

  app.post(
    '/v1/public/production-helper/jobs/:jobId/progress',
    {
      config: {
        access: access.public(),
        rateLimit: {
          max: limits.progressPerMinute,
          timeWindow: 60_000,
          keyGenerator: helperLimitKey('production-helper-progress'),
        },
      },
      onRequest: findHelper,
      preValidation: onlyHelpers,
      schema: {
        summary: 'Say that Claude still runs on an order, as the computer that started it',
        description:
          'Send `Authorization: Helper <key>`, as for waiting; any other key is 401 with nothing ' +
          'more. `attempt` is the one the wait answered with the order. Keeps the order for ' +
          'another two hours, as a report does, and when nobody wrote a line for ' +
          `${String(HELPER_QUIET_MS / 60_000)} minutes writes one with the minutes since it was ` +
          'taken (`added`). The words are the server’s own: a helper sends no text. 409 ' +
          '`not_taken` while Claude has not taken that try yet (ask again later), `not_yours` ' +
          'when the order is no longer that try’s or closed (stop sending); 404 for an order the ' +
          'workspace does not have under that brand.',
        tags: ['content'],
        security: [],
        params: z.object({ jobId: z.uuid() }),
        body: z.strictObject({
          brandId: z.uuid(),
          attempt: z.number().int().min(1).max(MAX_PRODUCTION_ATTEMPTS),
        }),
        response: { 200: z.object({ added: z.boolean() }) },
      },
    },
    async (request) =>
      unwrap(
        await helpers.progress(requireHelper(request), {
          brandId: request.body.brandId,
          jobId: request.params.jobId,
          attempt: request.body.attempt,
        }),
      ),
  );

  done();
};
