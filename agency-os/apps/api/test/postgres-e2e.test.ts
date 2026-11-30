/**
 * End to end against a real PostgreSQL (RLS on): real JWT verification, real
 * adapters, real audit chain. Only the identity provider is local.
 */
import { appendAuditEvent } from '@agency-os/audit';
import { createDatabase, withAccessScope, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId, type UserId } from '@agency-os/kernel';
import { createLogger } from '@agency-os/observability';
import { withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createApprovalsService, createKyselyApprovalsUnitOfWork } from '@agency-os/approvals';
import { createApprovalsAdapter } from '../src/adapters/approvals.js';
import { createPostgresAdapters } from '../src/adapters/postgres.js';
import { createJwtVerifier } from '../src/auth/token-verifier.js';
import { buildApp, type ApiServer } from '../src/http/app.js';
import { AUDIENCE, createTestIssuer, ISSUER, NOW, type TestIssuer } from './tokens.js';

const { adminUrl, appUrl } = inject('postgres');

interface Seeded {
  tenantId: TenantId;
  otherTenantId: TenantId;
  userId: UserId;
  subject: string;
}

async function seed(role: string): Promise<Seeded> {
  const suffix = randomBytes(5).toString('hex');
  const seeded: Seeded = {
    tenantId: uuidV7Generator.next<'TenantId'>(),
    otherTenantId: uuidV7Generator.next<'TenantId'>(),
    userId: uuidV7Generator.next<'UserId'>(),
    subject: `idp|e2e-${suffix}`,
  };
  await withClient(adminUrl, async (client) => {
    await client.query(
      'INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $3), ($4, $5, $6)',
      [
        seeded.tenantId,
        `sound-healing-${suffix}`,
        'Sound Healing Studio',
        seeded.otherTenantId,
        `other-${suffix}`,
        'Other Brand',
      ],
    );
    await client.query(
      'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)',
      [seeded.userId, seeded.subject, `e2e-${suffix}@example.com`, 'E2E User'],
    );
    await client.query(
      'INSERT INTO core.memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)',
      [uuidV7Generator.next(), seeded.tenantId, seeded.userId, role],
    );
  });
  return seeded;
}

describe('API end to end (PostgreSQL + RLS)', () => {
  let db: Database;
  let app: ApiServer;
  let issuer: TestIssuer;

  beforeAll(async () => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'api-e2e',
      maxConnections: 4,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 5_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    issuer = await createTestIssuer();
    app = await buildApp({
      logger: createLogger({ service: 'api-e2e', level: 'silent', environment: 'test' }),
      version: 'e2e',
      ids: uuidV7Generator,
      tokenVerifier: createJwtVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        keys: issuer.keys,
        clock: { now: () => NOW },
      }),
      ...createPostgresAdapters(db),
      approvals: createApprovalsAdapter(
        createApprovalsService({
          uow: createKyselyApprovalsUnitOfWork(db, uuidV7Generator),
          ids: uuidV7Generator,
          clock: { now: () => NOW },
        }),
      ),
      rateLimit: { max: 1_000, timeWindowMs: 60_000 },
      trustProxy: false,
    });
  });

  afterAll(async () => {
    await app.close();
    await db.destroy();
  });

  const get = async (url: string, subject: string) =>
    app.inject({
      method: 'GET',
      url,
      headers: { authorization: `Bearer ${await issuer.sign({ sub: subject })}` },
    });

  it('is ready when the database is reachable', async () => {
    expect((await app.inject({ method: 'GET', url: '/health/ready' })).statusCode).toBe(200);
  });

  it('resolves the signed-in user and lists only their tenants', async () => {
    const seeded = await seed('client_admin');
    const response = await get('/v1/me', seeded.subject);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      userId: seeded.userId,
      memberships: [
        { tenantId: seeded.tenantId, tenantName: 'Sound Healing Studio', role: 'client_admin' },
      ],
    });
  });

  it('serves a member their tenant and hides every other tenant', async () => {
    const seeded = await seed('client_viewer');
    const own = await get(`/v1/tenants/${seeded.tenantId}`, seeded.subject);
    expect(own.statusCode).toBe(200);
    expect(own.json()).toMatchObject({
      id: seeded.tenantId,
      name: 'Sound Healing Studio',
      status: 'active',
    });

    const other = await get(`/v1/tenants/${seeded.otherTenantId}`, seeded.subject);
    expect(other.statusCode).toBe(404);
  });

  it('verifies the tenant audit chain for a role with audit.verify', async () => {
    const seeded = await seed('client_admin');
    for (const action of ['booking.requested', 'booking.confirmed']) {
      await withAccessScope(db, { tenantId: seeded.tenantId }, (trx) =>
        appendAuditEvent(
          trx,
          {
            tenantId: seeded.tenantId,
            occurredAt: new Date('2026-12-01T00:00:00.000Z'),
            actor: { type: 'agent', id: 'conversation-agent' },
            action,
          },
          uuidV7Generator,
        ),
      );
    }
    const response = await get(`/v1/tenants/${seeded.tenantId}/audit/verification`, seeded.subject);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ verified: true, lastVerifiedSeq: '2' });
  });

  it('reports a broken chain with the failing sequence', async () => {
    const seeded = await seed('agency_owner');
    await withAccessScope(db, { tenantId: seeded.tenantId }, (trx) =>
      appendAuditEvent(
        trx,
        {
          tenantId: seeded.tenantId,
          occurredAt: new Date(0),
          actor: { type: 'system', id: 's' },
          action: 'tenant.created',
        },
        uuidV7Generator,
      ),
    );
    await withClient(adminUrl, async (client) => {
      await client.query('BEGIN');
      await client.query(
        'ALTER TABLE core.audit_events DISABLE TRIGGER audit_events_forbid_update_delete',
      );
      await client.query(
        `UPDATE core.audit_events SET action = 'tenant.deleted' WHERE tenant_id = $1`,
        [seeded.tenantId],
      );
      await client.query(
        'ALTER TABLE core.audit_events ENABLE TRIGGER audit_events_forbid_update_delete',
      );
      await client.query('COMMIT');
    });
    const response = await get(`/v1/tenants/${seeded.tenantId}/audit/verification`, seeded.subject);
    expect(response.json()).toEqual({
      verified: false,
      lastVerifiedSeq: '0',
      brokenAtSeq: '1',
      reason: 'hash_mismatch',
    });
  });

  it('rejects a valid token whose user does not exist in the directory', async () => {
    expect((await get('/v1/me', 'idp|nobody')).statusCode).toBe(401);
  });

  it('rejects a disabled user', async () => {
    const seeded = await seed('ops');
    await withClient(adminUrl, (client) =>
      client.query("UPDATE core.users SET status = 'disabled' WHERE id = $1", [seeded.userId]),
    );
    expect((await get('/v1/me', seeded.subject)).statusCode).toBe(401);
  });

  it('runs an approval from agent request to human decision, with audit and outbox', async () => {
    const seeded = await seed('client_approver');
    const service = createApprovalsService({
      uow: createKyselyApprovalsUnitOfWork(db, uuidV7Generator),
      ids: uuidV7Generator,
      clock: { now: () => NOW },
    });
    const opened = await service.request({
      tenantId: seeded.tenantId,
      kind: 'content.publish',
      subject: { type: 'content_item', id: 'post-1' },
      requestedBy: { type: 'agent', id: 'content-agent' },
      payload: { caption: 'Sound bath' },
    });
    const approvalId = opened.ok ? opened.value.id : '';

    const queue = await get(`/v1/tenants/${seeded.tenantId}/approvals`, seeded.subject);
    expect(queue.json<{ items: { id: string }[] }>().items.map((item) => item.id)).toEqual([
      approvalId,
    ]);

    const decided = await app.inject({
      method: 'POST',
      url: `/v1/tenants/${seeded.tenantId}/approvals/${approvalId}/decision`,
      headers: { authorization: `Bearer ${await issuer.sign({ sub: seeded.subject })}` },
      payload: { decision: 'approve' },
    });
    expect(decided.statusCode).toBe(200);
    expect(decided.json()).toMatchObject({ status: 'approved', decision: { by: seeded.userId } });

    const rows = await withClient(adminUrl, async (client) => ({
      audit: (
        await client.query<{ action: string; actor_id: string }>(
          'SELECT action, actor_id FROM core.audit_events WHERE tenant_id = $1 ORDER BY seq',
          [seeded.tenantId],
        )
      ).rows,
      outbox: (
        await client.query<{ event_type: string }>(
          'SELECT event_type FROM core.outbox_events WHERE tenant_id = $1 ORDER BY created_at, id',
          [seeded.tenantId],
        )
      ).rows.map((row) => row.event_type),
    }));
    expect(rows.audit).toEqual([
      { action: 'approval.requested', actor_id: 'content-agent' },
      { action: 'approval.approved', actor_id: seeded.userId },
    ]);
    expect(rows.outbox).toEqual(['approval.requested', 'approval.decided']);

    const emptied = await get(`/v1/tenants/${seeded.tenantId}/approvals`, seeded.subject);
    expect(emptied.json()).toEqual({ items: [] });
  });

  it('never shows or decides another tenant’s approvals', async () => {
    const [mine, theirs] = await Promise.all([seed('client_admin'), seed('client_admin')]);
    const service = createApprovalsService({
      uow: createKyselyApprovalsUnitOfWork(db, uuidV7Generator),
      ids: uuidV7Generator,
      clock: { now: () => NOW },
    });
    const opened = await service.request({
      tenantId: theirs.tenantId,
      kind: 'content.publish',
      subject: { type: 'content_item', id: 'secret-post' },
      requestedBy: { type: 'agent', id: 'content-agent' },
    });
    const theirApproval = opened.ok ? opened.value.id : '';

    const queue = await get(`/v1/tenants/${mine.tenantId}/approvals`, mine.subject);
    expect(queue.json()).toEqual({ items: [] });

    const attempt = await app.inject({
      method: 'POST',
      url: `/v1/tenants/${mine.tenantId}/approvals/${theirApproval}/decision`,
      headers: { authorization: `Bearer ${await issuer.sign({ sub: mine.subject })}` },
      payload: { decision: 'approve' },
    });
    expect(attempt.statusCode).toBe(404);
  });
});
