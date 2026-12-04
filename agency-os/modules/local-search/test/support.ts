/** Test wiring for the Local Search engine against PostgreSQL 17: a tenant with a person and a brand. */
import { createDatabase, type Database, type ScopedTransaction } from '@agency-os/db';
import { AppError, err, ok, uuidV7Generator, type TenantId, type UserId } from '@agency-os/kernel';
import type { BrandModelFacts } from '@agency-os/onboarding/contract';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { inject } from 'vitest';
import {
  createLocalSearchService,
  type LocalSearchService,
} from '../src/application/local-search-service.js';
import type {
  ApprovalGateway,
  ContentIdea,
  GeoResearch,
  LocalSearchScope,
} from '../src/application/ports.js';
import type { BrandId } from '../src/domain/ids.js';
import { createUnconfiguredGbpConnector } from '../src/infrastructure/gbp.js';
import { createKyselyLocalSearchUnitOfWork } from '../src/infrastructure/kysely-local-search.js';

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
      `ls-${suffix}`,
    ]);
    await client.query(
      'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)',
      [userId, `idp|${suffix}`, `${suffix}@example.com`, 'Community lead'],
    );
    await client.query(
      'INSERT INTO core.memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)',
      [ids.next(), tenantId, userId, 'ops'],
    );
    await client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'Lampang Sun Co.',
    ]);
  });
  return { tenantId, brandId, userId };
}

/**
 * A stand-in for the approvals module inside the module's transaction: it writes and decides real
 * rows in core.approval_requests (the foreign keys need them), with the same once-only rule.
 */
export function testApprovals(trx: ScopedTransaction, scope: LocalSearchScope): ApprovalGateway {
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

export const EMPTY_GEO: GeoResearch = {
  baseline: null,
  current: { answers: 0, mentionRate: null, shareOfVoice: null, latestObservedOn: null },
  comparison: null,
  observations: [],
};

/** What the other modules answer, per brand, changeable per test. */
export interface BrandStub {
  model: BrandModelFacts | null;
  profile: { serviceAreas: readonly string[]; prohibitedClaims: readonly string[] } | null;
  keywords: readonly string[];
  geo: GeoResearch;
  contentFails: boolean;
  /** The Content Engine answers with an item id it never stored. */
  contentPhantom: boolean;
}

export interface Harness {
  readonly clock: ManualClock;
  readonly service: LocalSearchService;
  /** Settings for a brand; unknown brands answer as a legacy brand with an approved profile. */
  stub(brandId: string): BrandStub;
  readonly ideas: ContentIdea[];
}

export function harness(db: Database): Harness {
  const clock = new ManualClock('2026-12-04T03:00:00.000Z');
  const stubs = new Map<string, BrandStub>();
  const ideas: ContentIdea[] = [];
  const stub = (brandId: string): BrandStub => {
    let found = stubs.get(brandId);
    if (found === undefined) {
      found = {
        model: { businessModel: null, claimPacks: [] },
        profile: { serviceAreas: ['ลำปาง'], prohibitedClaims: ['ดีที่สุดในประเทศ'] },
        keywords: [],
        geo: EMPTY_GEO,
        contentFails: false,
        contentPhantom: false,
      };
      stubs.set(brandId, found);
    }
    return found;
  };
  const service = createLocalSearchService({
    uow: createKyselyLocalSearchUnitOfWork({ db, ids, approvalsIn: testApprovals }),
    brands: {
      brandModel: (ref) => Promise.resolve(stub(ref.brandId).model),
      approvedProfile: (ref) => Promise.resolve(stub(ref.brandId).profile),
    },
    research: {
      keywordQueries: (ref) => Promise.resolve(stub(ref.brandId).keywords),
      geo: (ref) => Promise.resolve(stub(ref.brandId).geo),
    },
    content: {
      async createIdea(ref, idea, actor) {
        if (stub(ref.brandId).contentFails) {
          return err(new AppError('CONFLICT', 'The content board refused the idea'));
        }
        ideas.push(idea);
        const itemId = ids.next();
        if (stub(ref.brandId).contentPhantom) return ok({ itemId });
        // The real Content Engine stores an idea; area_pages has a foreign key to it.
        await admin((client) =>
          client.query(
            `INSERT INTO content.items (id, tenant_id, brand_id, format, channel, audience, language, title, status, created_by_type, created_by_id)
             VALUES ($1, $2, $3, 'blog_post', 'website', $4, 'th', $5, 'idea', $6, $7)`,
            [itemId, ref.tenantId, ref.brandId, idea.audience, idea.title, actor.type, actor.id],
          ),
        );
        return ok({ itemId });
      },
    },
    gbp: createUnconfiguredGbpConnector(),
    ids,
    clock,
  });
  return { clock, service, stub, ideas };
}

export const auditRows = (tenantId: TenantId) =>
  admin(async (client) => {
    const result = await client.query<{
      action: string;
      actor_type: string;
      target_type: string;
      target_id: string;
      metadata: Record<string, unknown>;
    }>(
      'SELECT action, actor_type, target_type, target_id, metadata FROM core.audit_events WHERE tenant_id = $1 ORDER BY seq',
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

export const approvalRows = (tenantId: TenantId) =>
  admin(async (client) => {
    const result = await client.query<{
      kind: string;
      status: string;
      payload: Record<string, unknown>;
    }>(
      'SELECT kind, status, payload FROM core.approval_requests WHERE tenant_id = $1 ORDER BY created_at, id',
      [tenantId],
    );
    return result.rows;
  });
