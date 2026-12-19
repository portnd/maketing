import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import {
  checkHeartbeat,
  connectHelper,
  encodeHelperToken,
  hashHelperToken,
  HELPER_TOKEN_BYTES,
  isOnline,
  MAX_WAITING_FOR_HELPER,
  parseHelperToken,
  presenceOf,
  unknownHelper,
  type HelperHeartbeat,
  type HelperPresence,
  type HelperToken,
  type ProductionHelper,
  type ProductionHelperId,
} from '../domain/production-helper.js';
import type { ProductionJob } from '../domain/production.js';
import type { ContentTransaction, ContentUnitOfWork } from './ports.js';
import type { HelperKeys, Pause, SecureRandom } from './production-ports.js';
import { MAX_QUEUE_JOBS } from './production-service.js';

/** Computers a workspace may have connected at once; a list a person can still read. */
export const MAX_CONNECTED_HELPERS = 10;
/** How long a helper's question is held open when nothing waits. */
export const DEFAULT_HELPER_HOLD_MS = 25_000;
/** How often a held question looks at the queue again. */
export const DEFAULT_HELPER_INTERVAL_MS = 1_000;

/** The helper a key belongs to, once the key was checked. */
export interface HelperIdentity {
  readonly id: ProductionHelperId;
  readonly tenantId: TenantId;
}

export interface ConnectedHelper {
  readonly helper: ProductionHelper;
  readonly online: boolean;
}

export interface QueuePresence {
  readonly presence: HelperPresence;
  /** The workspace's orders a worker could take now, oldest first: a piece's place in line. */
  readonly waiting: readonly ProductionJob[];
}

/**
 * The computers that start Claude when an order arrives (ADR 0066). The system still never calls
 * Claude: a helper asks, is told at once when an order waits, and starts Claude, which takes the
 * order under a person's login like before.
 */
export interface ProductionHelperService {
  /** Connects a computer; the key is in the answer only, once. */
  connect(command: {
    readonly tenantId: TenantId;
    readonly name: string;
    readonly by: UserId;
  }): Promise<Result<{ readonly helper: ProductionHelper; readonly token: HelperToken }, AppError>>;
  /** The key stops working at once. Revoking twice is fine; an unknown helper is `NOT_FOUND`. */
  revoke(command: {
    readonly tenantId: TenantId;
    readonly helperId: ProductionHelperId;
    readonly by: UserId;
  }): Promise<Result<void, AppError>>;
  connected(tenantId: TenantId): Promise<Result<readonly ConnectedHelper[], AppError>>;
  presence(tenantId: TenantId): Promise<Result<QueuePresence, AppError>>;
  /** `UNAUTHENTICATED`, with nothing about why, for a malformed, unknown or revoked key. */
  authenticate(rawToken: string): Promise<Result<HelperIdentity, AppError>>;
  /**
   * Records what the helper said, then answers at once when orders wait; otherwise looks again
   * every `intervalMs` until one does or `holdMs` ran out, and records it again before answering.
   * Stops looking, and answers nothing, when `signal` aborts.
   */
  wait(command: {
    readonly helper: HelperIdentity;
    readonly heartbeat: HelperHeartbeat;
    readonly signal: AbortSignal;
    readonly holdMs?: number;
    readonly intervalMs?: number;
  }): Promise<Result<readonly ProductionJob[], AppError>>;
}

const notFound = () => new AppError('NOT_FOUND', 'Production helper not found');

function auditHelper(
  tx: ContentTransaction,
  helper: ProductionHelper,
  step: 'connected' | 'revoked',
  by: UserId,
  now: Date,
) {
  // The name may name a person; the id is enough to find the row. The key is never recorded.
  return tx.effects.audit({
    occurredAt: now,
    actor: { type: 'user', id: by },
    action: `content.production_helper_${step}`,
    target: { type: 'production_helper', id: helper.id },
    metadata: { helperId: helper.id },
  });
}

export function createProductionHelperService(deps: {
  readonly uow: ContentUnitOfWork;
  readonly keys: HelperKeys;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  readonly random: SecureRandom;
  readonly pause: Pause;
}): ProductionHelperService {
  const inTenant = <T>(tenantId: TenantId, work: (tx: ContentTransaction) => Promise<T>) =>
    deps.uow.run({ tenantId }, work);

  const look = (tenantId: TenantId, limit: number) =>
    inTenant(tenantId, (tx) => tx.production.waiting(deps.clock.now(), limit));

  const seen = (helper: HelperIdentity, heartbeat: HelperHeartbeat) =>
    inTenant(helper.tenantId, (tx) =>
      tx.helpers.recordSeen(helper.id, heartbeat, deps.clock.now()),
    );

  return {
    async connect(command) {
      const now = deps.clock.now();
      const connected = connectHelper({
        id: deps.ids.next<'ProductionHelperId'>(),
        tenantId: command.tenantId,
        name: command.name,
        by: command.by,
        now,
      });
      if (!connected.ok) return connected;
      const helper = connected.value;
      const token = encodeHelperToken(deps.random.bytes(HELPER_TOKEN_BYTES));
      return inTenant(command.tenantId, async (tx) => {
        const others = await tx.helpers.connected(MAX_CONNECTED_HELPERS);
        if (others.length >= MAX_CONNECTED_HELPERS) {
          return err(
            new AppError('CONFLICT', 'Too many connected computers', {
              details: { reason: 'too_many_helpers' },
            }),
          );
        }
        await tx.helpers.insert(helper, hashHelperToken(token), now);
        expectOk(await auditHelper(tx, helper, 'connected', command.by, now));
        return ok({ helper, token });
      });
    },

    revoke: (command) =>
      inTenant(command.tenantId, async (tx): Promise<Result<void, AppError>> => {
        const helper = await tx.helpers.findForUpdate(command.helperId);
        if (helper === undefined) return err(notFound());
        if (helper.revokedAt !== null) return ok(undefined);
        const now = deps.clock.now();
        await tx.helpers.revoke(helper.id, now);
        expectOk(await auditHelper(tx, helper, 'revoked', command.by, now));
        return ok(undefined);
      }),

    async connected(tenantId) {
      const helpers = await inTenant(tenantId, (tx) => tx.helpers.connected(MAX_CONNECTED_HELPERS));
      const now = deps.clock.now();
      return ok(helpers.map((helper) => ({ helper, online: isOnline(helper, now) })));
    },

    async presence(tenantId) {
      const [helpers, waiting] = await inTenant(tenantId, (tx) =>
        Promise.all([
          tx.helpers.connected(MAX_CONNECTED_HELPERS),
          tx.production.waiting(deps.clock.now(), MAX_QUEUE_JOBS),
        ]),
      );
      return ok({ presence: presenceOf(helpers, deps.clock.now()), waiting });
    },

    async authenticate(rawToken) {
      const token = parseHelperToken(rawToken);
      if (!token.ok) return token;
      const found = await deps.keys.find(hashHelperToken(token.value));
      if (found === undefined || found.revoked) return err(unknownHelper());
      return ok({ id: found.id, tenantId: found.tenantId });
    },

    async wait(command) {
      const heartbeat = checkHeartbeat(command.heartbeat);
      if (!heartbeat.ok) return heartbeat;
      // A key revoked since it was checked stops here, before anything is told.
      if (!(await seen(command.helper, heartbeat.value))) return err(unknownHelper());
      let jobs = await look(command.helper.tenantId, MAX_WAITING_FOR_HELPER);
      if (jobs.length > 0) return ok(jobs);
      const intervalMs = Math.max(1, command.intervalMs ?? DEFAULT_HELPER_INTERVAL_MS);
      const rounds = Math.ceil(Math.max(0, command.holdMs ?? DEFAULT_HELPER_HOLD_MS) / intervalMs);
      for (let round = 0; round < rounds && jobs.length === 0; round += 1) {
        if (!(await deps.pause(intervalMs, command.signal))) return ok([]);
        jobs = await look(command.helper.tenantId, MAX_WAITING_FOR_HELPER);
      }
      if (!(await seen(command.helper, heartbeat.value))) return err(unknownHelper());
      return ok(jobs);
    },
  };
}
