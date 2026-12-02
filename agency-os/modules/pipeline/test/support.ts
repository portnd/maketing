/** Test wiring for the pipeline against PostgreSQL 17: a tenant with a person and a brand. */
import { createDatabase, type Database, type ScopedTransaction } from '@agency-os/db';
import { AppError, err, ok, uuidV7Generator, type TenantId, type UserId } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { inject } from 'vitest';
import type { ApprovalGateway, PipelineScope } from '../src/application/ports.js';
import {
  createPipelineService,
  type PipelineService,
} from '../src/application/pipeline-service.js';
import type { BrandId } from '../src/domain/ids.js';
import { createKyselyPipelineUnitOfWork } from '../src/infrastructure/kysely-pipeline.js';

export const ids = uuidV7Generator;

export interface World {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly userId: UserId;
}

export const postgres = () => inject('postgres');

export function appDatabase(name: string): Database {
  return createDatabase({
    connectionString: postgres().appUrl,
    applicationName: name,
    maxConnections: 6,
    connectionTimeoutMs: 5_000,
    idleTimeoutMs: 1_000,
    statementTimeoutMs: 10_000,
    lockTimeoutMs: 5_000,
    idleInTransactionTimeoutMs: 10_000,
    tls: 'disabled',
  });
}

export const admin = <T>(fn: Parameters<typeof withClient<T>>[1]): Promise<T> =>
  withClient(postgres().adminUrl, fn);

export async function newWorld(): Promise<World> {
  const tenantId = ids.next<'TenantId'>();
  const brandId = ids.next<'BrandId'>();
  const userId = ids.next<'UserId'>();
  const suffix = randomBytes(5).toString('hex');
  await admin(async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
      tenantId,
      `pl-${suffix}`,
    ]);
    await client.query(
      'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)',
      [userId, `idp|${suffix}`, `${suffix}@example.com`, 'Sales lead'],
    );
    await client.query(
      'INSERT INTO core.memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)',
      [ids.next(), tenantId, userId, 'strategist'],
    );
    await client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'Sonora',
    ]);
  });
  return { tenantId, brandId, userId };
}

/**
 * A stand-in for the approvals module inside the pipeline's transaction: it writes and decides
 * real rows in core.approval_requests (the pipeline's foreign key needs them), with the same
 * once-only rule. The API end-to-end test wires the real module.
 */
export function testApprovals(trx: ScopedTransaction, scope: PipelineScope): ApprovalGateway {
  return {
    async open(request) {
      const id = ids.next();
      await trx
        .insertInto('core.approval_requests')
        .values({
          id,
          tenant_id: scope.tenantId,
          kind: request.kind,
          subject_type: request.subject.type,
          subject_id: request.subject.id,
          requested_by_type: request.requestedBy.type,
          requested_by_id: request.requestedBy.id,
          payload: JSON.stringify(request.payload),
        })
        .execute();
      return ok({ approvalId: id });
    },
    async decide(decision) {
      const result = await trx
        .updateTable('core.approval_requests')
        .set({
          status: decision.decision === 'approve' ? 'approved' : 'rejected',
          decided_by: decision.decidedBy,
          decided_at: sql<Date>`now()`,
        })
        .where('id', '=', decision.approvalId)
        .where('kind', '=', decision.kind)
        .where('status', '=', 'pending')
        .executeTakeFirst();
      return result.numUpdatedRows === 1n
        ? ok(undefined)
        : err(new AppError('CONFLICT', 'Approval already decided'));
    },
  };
}

/** What the other modules answer, changeable per test. */
export interface Stubs {
  offers: readonly string[] | null;
  brandExists: boolean;
}

export interface Harness {
  readonly clock: ManualClock;
  readonly service: PipelineService;
  readonly stubs: Stubs;
}

export function harness(db: Database, approvalsIn = testApprovals): Harness {
  const clock = new ManualClock('2026-12-02T03:00:00.000Z');
  const stubs: Stubs = { offers: ['Corporate workshop', 'Home session'], brandExists: true };
  const service = createPipelineService({
    uow: createKyselyPipelineUnitOfWork({ db, ids, approvalsIn }),
    brands: { exists: () => Promise.resolve(stubs.brandExists) },
    offers: { offerNames: () => Promise.resolve(stubs.offers) },
    ids,
    clock,
  });
  return { clock, service, stubs };
}

export const auditRows = (tenantId: TenantId) =>
  admin(async (client) => {
    const result = await client.query<{
      action: string;
      target_type: string;
      target_id: string;
      metadata: Record<string, unknown>;
    }>(
      'SELECT action, target_type, target_id, metadata FROM core.audit_events WHERE tenant_id = $1 ORDER BY seq',
      [tenantId],
    );
    return result.rows;
  });

export const outboxRows = (tenantId: TenantId) =>
  admin(async (client) => {
    const result = await client.query<{ event_type: string; payload: Record<string, unknown> }>(
      'SELECT event_type, payload FROM core.outbox_events WHERE tenant_id = $1 ORDER BY created_at, id',
      [tenantId],
    );
    return result.rows;
  });
