import { verifyAuditChain } from '@agency-os/audit';
import { createDatabase, withAccessScope, type Database } from '@agency-os/db';
import { AppError, err, uuidV7Generator, type TenantId, type UserId } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  createApprovalsService,
  type ApprovalsService,
} from '../src/application/approvals-service.js';
import type { ApprovalsUnitOfWork } from '../src/application/ports.js';
import type { ApprovalId, OpenApprovalInput } from '../src/domain/approval-request.js';
import {
  createKyselyApprovalsUnitOfWork,
  createScopedApprovalsUnitOfWork,
  toApprovalRequest,
} from '../src/infrastructure/kysely-approvals.js';

const { adminUrl, appUrl } = inject('postgres');
const admin = <T>(fn: Parameters<typeof withClient<T>>[1]) => withClient(adminUrl, fn);

interface Tenant {
  tenantId: TenantId;
  approver: UserId;
}

async function newTenant(): Promise<Tenant> {
  const tenantId = uuidV7Generator.next<'TenantId'>();
  const approver = uuidV7Generator.next<'UserId'>();
  const suffix = randomBytes(5).toString('hex');
  await admin(async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $3)', [
      tenantId,
      `ap-${suffix}`,
      'T',
    ]);
    await client.query(
      'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)',
      [approver, `idp|${suffix}`, `${suffix}@example.com`, 'Approver'],
    );
    await client.query(
      'INSERT INTO core.memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)',
      [uuidV7Generator.next(), tenantId, approver, 'client_approver'],
    );
  });
  return { tenantId, approver };
}

const openInput = (
  tenantId: TenantId,
  overrides: Partial<OpenApprovalInput> = {},
): OpenApprovalInput => ({
  tenantId,
  kind: 'content.publish',
  subject: { type: 'content_item', id: `post-${randomBytes(3).toString('hex')}` },
  requestedBy: { type: 'agent', id: 'content-agent' },
  payload: { caption: 'Sound bath for your team', channel: 'instagram' },
  ...overrides,
});

const auditActions = (tenantId: TenantId) =>
  admin(async (client) => {
    const result = await client.query<{ action: string }>(
      'SELECT action FROM core.audit_events WHERE tenant_id = $1 ORDER BY seq',
      [tenantId],
    );
    return result.rows.map((row) => row.action);
  });

const outboxEvents = (tenantId: TenantId) =>
  admin(async (client) => {
    const result = await client.query<{ event_type: string; payload: Record<string, unknown> }>(
      'SELECT event_type, payload FROM core.outbox_events WHERE tenant_id = $1 ORDER BY created_at, id',
      [tenantId],
    );
    return result.rows;
  });

const statusOf = (id: string) =>
  admin(async (client) => {
    const result = await client.query<{
      status: string;
      decided_by: string | null;
      decision_note: string | null;
    }>('SELECT status, decided_by, decision_note FROM core.approval_requests WHERE id = $1', [id]);
    return result.rows[0];
  });

describe('approvals (PostgreSQL)', () => {
  let db: Database;
  let uow: ApprovalsUnitOfWork;
  let service: ApprovalsService;
  const clock = new ManualClock('2026-12-01T03:00:00.000Z');

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'approvals-tests',
      maxConnections: 6,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 5_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    uow = createKyselyApprovalsUnitOfWork(db, uuidV7Generator);
    service = createApprovalsService({ uow, ids: uuidV7Generator, clock });
  });

  afterAll(async () => {
    await db.destroy();
  });

  async function opened(
    tenant: Tenant,
    overrides: Partial<OpenApprovalInput> = {},
  ): Promise<ApprovalId> {
    const result = await service.request(openInput(tenant.tenantId, overrides));
    if (!result.ok) throw result.error;
    return result.value.id;
  }

  it('opens a pending request with an audit record and an outbox event, atomically', async () => {
    const tenant = await newTenant();
    const id = await opened(tenant);

    expect(await statusOf(id)).toMatchObject({ status: 'pending', decided_by: null });
    expect(await auditActions(tenant.tenantId)).toEqual(['approval.requested']);
    expect(await outboxEvents(tenant.tenantId)).toEqual([
      {
        event_type: 'approval.requested',
        payload: { approvalId: id, kind: 'content.publish', expiresAt: null },
      },
    ]);
  });

  it('rejects an invalid request without writing anything', async () => {
    const tenant = await newTenant();
    const result = await service.request(openInput(tenant.tenantId, { kind: 'Not A Kind' }));
    expect(result.ok ? undefined : result.error.code).toBe('VALIDATION_FAILED');
    expect(await auditActions(tenant.tenantId)).toEqual([]);
  });

  it.each([
    ['approve', 'approved', 'approval.approved'],
    ['reject', 'rejected', 'approval.rejected'],
  ] as const)(
    '%s: records the decision, audits it and publishes approval.decided',
    async (decision, status, action) => {
      const tenant = await newTenant();
      const id = await opened(tenant);

      const result = await service.decide({
        tenantId: tenant.tenantId,
        approvalId: id,
        decision,
        decidedBy: tenant.approver,
        note: 'ตรวจแล้ว',
      });

      expect(result.ok && result.value.status).toBe(status);
      expect(await statusOf(id)).toEqual({
        status,
        decided_by: tenant.approver,
        decision_note: 'ตรวจแล้ว',
      });
      expect(await auditActions(tenant.tenantId)).toEqual(['approval.requested', action]);
      const events = await outboxEvents(tenant.tenantId);
      expect(events.at(-1)).toMatchObject({
        event_type: 'approval.decided',
        payload: { approvalId: id, decision, decidedBy: tenant.approver },
      });
      // The free-text note is personal data: it stays in the approval row only.
      expect(JSON.stringify(events)).not.toContain('ตรวจแล้ว');

      const chain = await withAccessScope(db, { tenantId: tenant.tenantId }, (trx) =>
        verifyAuditChain(trx, tenant.tenantId),
      );
      expect(chain.ok && chain.value.seq).toBe(2n);
    },
  );

  it('decides exactly once', async () => {
    const tenant = await newTenant();
    const id = await opened(tenant);
    const decide = () =>
      service.decide({
        tenantId: tenant.tenantId,
        approvalId: id,
        decision: 'approve',
        decidedBy: tenant.approver,
      });

    expect((await decide()).ok).toBe(true);
    const second = await decide();
    expect(second.ok ? undefined : second.error).toMatchObject({
      code: 'CONFLICT',
      details: { status: 'approved' },
    });
    expect(await auditActions(tenant.tenantId)).toEqual([
      'approval.requested',
      'approval.approved',
    ]);
  });

  it('lets only one of two concurrent decisions win', async () => {
    const tenant = await newTenant();
    const id = await opened(tenant);
    const results = await Promise.all(
      (['approve', 'reject'] as const).map((decision) =>
        service.decide({
          tenantId: tenant.tenantId,
          approvalId: id,
          decision,
          decidedBy: tenant.approver,
        }),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.flatMap((r) => (r.ok ? [] : [r.error.code]))).toEqual(['CONFLICT']);
    expect((await auditActions(tenant.tenantId)).length).toBe(2);
  });

  it('expires a request past its deadline, persists the expiry and refuses the decision', async () => {
    const tenant = await newTenant();
    const id = await opened(tenant, { expiresAt: new Date(clock.now().getTime() + 60_000) });
    clock.advance(60_000);
    try {
      const result = await service.decide({
        tenantId: tenant.tenantId,
        approvalId: id,
        decision: 'approve',
        decidedBy: tenant.approver,
      });
      expect(result.ok ? undefined : result.error).toMatchObject({
        code: 'CONFLICT',
        message: 'Approval has expired',
      });
      expect((await statusOf(id))?.status).toBe('expired');
      expect(await auditActions(tenant.tenantId)).toEqual([
        'approval.requested',
        'approval.expired',
      ]);
      expect((await outboxEvents(tenant.tenantId)).map((e) => e.event_type)).toEqual([
        'approval.requested',
        'approval.expired',
      ]);
    } finally {
      clock.set('2026-12-01T03:00:00.000Z');
    }
  });

  it('answers NOT_FOUND for unknown ids and for other tenants’ requests (RLS)', async () => {
    const [mine, theirs] = await Promise.all([newTenant(), newTenant()]);
    const theirId = await opened(theirs);
    for (const approvalId of [uuidV7Generator.next<'ApprovalId'>(), theirId]) {
      const result = await service.decide({
        tenantId: mine.tenantId,
        approvalId,
        decision: 'approve',
        decidedBy: mine.approver,
      });
      expect(result.ok ? undefined : result.error.code).toBe('NOT_FOUND');
    }
    expect((await statusOf(theirId))?.status).toBe('pending');
  });

  it('rolls back the decision when a side effect fails', async () => {
    const tenant = await newTenant();
    const id = await opened(tenant);
    const failingPublish: ApprovalsUnitOfWork = {
      run: (scope, work) =>
        uow.run(scope, (tx) =>
          work({
            ...tx,
            effects: {
              ...tx.effects,
              publish: () => Promise.resolve(err(new AppError('INTERNAL', 'broker'))),
            },
          }),
        ),
    };
    const fragile = createApprovalsService({ uow: failingPublish, ids: uuidV7Generator, clock });

    await expect(
      fragile.decide({
        tenantId: tenant.tenantId,
        approvalId: id,
        decision: 'approve',
        decidedBy: tenant.approver,
      }),
    ).rejects.toThrow('broker');
    expect((await statusOf(id))?.status).toBe('pending');
    expect(await auditActions(tenant.tenantId)).toEqual(['approval.requested']);
  });

  it('lists pending requests oldest first, page by page, scoped to the tenant', async () => {
    const [tenant, other] = await Promise.all([newTenant(), newTenant()]);
    const ids: ApprovalId[] = [];
    for (let i = 0; i < 5; i += 1) {
      clock.advance(1_000);
      ids.push(await opened(tenant));
    }
    await opened(other);
    const [, , decidedId] = ids;
    if (decidedId === undefined) throw new Error('expected five approvals');
    await service.decide({
      tenantId: tenant.tenantId,
      approvalId: decidedId,
      decision: 'reject',
      decidedBy: tenant.approver,
    });

    const seen: ApprovalId[] = [];
    let page = await service.listPending({
      tenantId: tenant.tenantId,
      userId: tenant.approver,
      page: { limit: 2 },
    });
    seen.push(...page.items.map((item) => item.id));
    while (page.next) {
      page = await service.listPending({
        tenantId: tenant.tenantId,
        userId: tenant.approver,
        page: { limit: 2, after: page.next },
      });
      seen.push(...page.items.map((item) => item.id));
    }

    expect(seen).toEqual(ids.filter((id) => id !== decidedId));
    const [first] = (
      await service.listPending({
        tenantId: tenant.tenantId,
        userId: tenant.approver,
        page: { limit: 1 },
      })
    ).items;
    const hidden = await service.listPending({
      tenantId: tenant.tenantId,
      userId: tenant.approver,
      page: { limit: 10 },
      hiddenKinds: [first?.kind ?? ''],
    });
    expect(hidden.items).toEqual([]);
  });

  it('refuses to map a row whose status the code does not know', () => {
    expect(() =>
      toApprovalRequest({
        id: 'x',
        tenant_id: 't',
        kind: 'a.b',
        subject_type: 's',
        subject_id: 's',
        status: 'archived',
        requested_by_type: 'agent',
        requested_by_id: 'a',
        payload: {},
        expires_at: null,
        decided_by: null,
        decided_at: null,
        decision_note: null,
        created_at: new Date(0),
        updated_at: new Date(0),
      }),
    ).toThrow('Unexpected approval status value from database');
  });

  describe('expire (called by the approval-gate workflow)', () => {
    it('leaves a request that is not yet due untouched', async () => {
      const tenant = await newTenant();
      const id = await opened(tenant, { expiresAt: new Date(clock.now().getTime() + 60_000) });
      const result = await service.expire({ tenantId: tenant.tenantId, approvalId: id });
      expect(result).toEqual({ ok: true, value: 'pending' });
      expect(await auditActions(tenant.tenantId)).toEqual(['approval.requested']);
    });

    it('expires an overdue request with audit and outbox, and is idempotent', async () => {
      const tenant = await newTenant();
      const expiresAt = new Date(clock.now().getTime() + 60_000);
      const id = await opened(tenant, { expiresAt });
      expect((await outboxEvents(tenant.tenantId))[0]?.payload).toMatchObject({
        expiresAt: expiresAt.toISOString(),
      });
      clock.advance(60_000);
      try {
        expect(await service.expire({ tenantId: tenant.tenantId, approvalId: id })).toEqual({
          ok: true,
          value: 'expired',
        });
        expect(await service.expire({ tenantId: tenant.tenantId, approvalId: id })).toEqual({
          ok: true,
          value: 'expired',
        });
        expect(await auditActions(tenant.tenantId)).toEqual([
          'approval.requested',
          'approval.expired',
        ]);
      } finally {
        clock.set('2026-12-01T03:00:00.000Z');
      }
    });

    it('reports a decided request without changing it', async () => {
      const tenant = await newTenant();
      const id = await opened(tenant, { expiresAt: new Date(clock.now().getTime() + 1_000) });
      await service.decide({
        tenantId: tenant.tenantId,
        approvalId: id,
        decision: 'approve',
        decidedBy: tenant.approver,
      });
      clock.advance(5_000);
      try {
        expect(await service.expire({ tenantId: tenant.tenantId, approvalId: id })).toEqual({
          ok: true,
          value: 'approved',
        });
      } finally {
        clock.set('2026-12-01T03:00:00.000Z');
      }
    });

    it('answers NOT_FOUND for an unknown request', async () => {
      const tenant = await newTenant();
      const result = await service.expire({
        tenantId: tenant.tenantId,
        approvalId: uuidV7Generator.next<'ApprovalId'>(),
      });
      expect(result.ok ? undefined : result.error.code).toBe('NOT_FOUND');
    });
  });

  describe('module-decided kinds', () => {
    const owned = () =>
      createApprovalsService({
        uow,
        ids: uuidV7Generator,
        clock,
        moduleDecidedKinds: ['pipeline.outreach'],
      });

    it('refuses a plain decision on a kind its module decides, and changes nothing', async () => {
      const tenant = await newTenant();
      const id = await opened(tenant, { kind: 'pipeline.outreach' });
      const result = await owned().decide({
        tenantId: tenant.tenantId,
        approvalId: id,
        decision: 'approve',
        decidedBy: tenant.approver,
      });
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT', details: { reason: 'decided_in_module' } },
      });
      expect((await statusOf(id))?.status).toBe('pending');
    });

    it('lets the owning module decide by naming the kind, and nothing else', async () => {
      const tenant = await newTenant();
      const id = await opened(tenant, { kind: 'pipeline.outreach' });
      const wrongKind = await owned().decide({
        tenantId: tenant.tenantId,
        approvalId: id,
        decision: 'approve',
        decidedBy: tenant.approver,
        kind: 'pipeline.proposal',
      });
      expect(wrongKind).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
      const decided = await owned().decide({
        tenantId: tenant.tenantId,
        approvalId: id,
        decision: 'reject',
        decidedBy: tenant.approver,
        kind: 'pipeline.outreach',
      });
      expect(decided).toMatchObject({ ok: true, value: { status: 'rejected' } });
    });

    it('still decides other kinds plainly', async () => {
      const tenant = await newTenant();
      const id = await opened(tenant);
      const result = await owned().decide({
        tenantId: tenant.tenantId,
        approvalId: id,
        decision: 'approve',
        decidedBy: tenant.approver,
      });
      expect(result).toMatchObject({ ok: true, value: { status: 'approved' } });
    });
  });

  describe('inside another module’s transaction', () => {
    it('commits with the enclosing transaction', async () => {
      const tenant = await newTenant();
      const scope = { tenantId: tenant.tenantId, userId: tenant.approver };
      const id = await withAccessScope(db, scope, async (trx) => {
        const inner = createApprovalsService({
          uow: createScopedApprovalsUnitOfWork(trx, scope, uuidV7Generator),
          ids: uuidV7Generator,
          clock,
        });
        const request = await inner.request(openInput(tenant.tenantId));
        if (!request.ok) throw request.error;
        await inner.decide({
          tenantId: tenant.tenantId,
          approvalId: request.value.id,
          decision: 'approve',
          decidedBy: tenant.approver,
        });
        return request.value.id;
      });
      expect(await statusOf(id)).toMatchObject({ status: 'approved' });
      expect(await auditActions(tenant.tenantId)).toEqual([
        'approval.requested',
        'approval.approved',
      ]);
    });

    it('rolls back with the enclosing transaction', async () => {
      const tenant = await newTenant();
      const scope = { tenantId: tenant.tenantId };
      await expect(
        withAccessScope(db, scope, async (trx) => {
          const inner = createApprovalsService({
            uow: createScopedApprovalsUnitOfWork(trx, scope, uuidV7Generator),
            ids: uuidV7Generator,
            clock,
          });
          await inner.request(openInput(tenant.tenantId));
          throw new Error('the owning module failed');
        }),
      ).rejects.toThrow('the owning module failed');
      expect(await auditActions(tenant.tenantId)).toEqual([]);
      expect(await outboxEvents(tenant.tenantId)).toEqual([]);
    });

    it('refuses a scope other than the transaction’s', async () => {
      const [tenant, other] = await Promise.all([newTenant(), newTenant()]);
      await withAccessScope(db, { tenantId: tenant.tenantId }, (trx) => {
        const scoped = createScopedApprovalsUnitOfWork(
          trx,
          { tenantId: tenant.tenantId },
          uuidV7Generator,
        );
        expect(() => scoped.run({ tenantId: other.tenantId }, () => Promise.resolve(1))).toThrow(
          'differs from the enclosing transaction',
        );
        expect(() =>
          scoped.run({ tenantId: tenant.tenantId, userId: tenant.approver }, () =>
            Promise.resolve(1),
          ),
        ).toThrow('differs from the enclosing transaction');
        return Promise.resolve();
      });
    });

    it('opens with the id the owning module chose and decides its kind (content review)', async () => {
      const tenant = await newTenant();
      const scope = { tenantId: tenant.tenantId, userId: tenant.approver };
      const KIND = 'content.review';
      const id = uuidV7Generator.next<'ApprovalId'>();
      const inner = (trx: Parameters<typeof createScopedApprovalsUnitOfWork>[0]) =>
        createApprovalsService({
          uow: createScopedApprovalsUnitOfWork(trx, scope, uuidV7Generator),
          ids: uuidV7Generator,
          clock,
          moduleDecidedKinds: [KIND],
        });
      const openedNow = await withAccessScope(db, scope, (trx) =>
        inner(trx).request({ ...openInput(tenant.tenantId, { kind: KIND }), id }),
      );
      expect(openedNow).toMatchObject({ ok: true, value: { id, kind: KIND, status: 'pending' } });

      const decided = await withAccessScope(db, scope, (trx) =>
        inner(trx).decide({
          tenantId: tenant.tenantId,
          approvalId: id,
          kind: KIND,
          decision: 'reject',
          decidedBy: tenant.approver,
          note: 'แก้คำว่า "รักษา"',
        }),
      );
      expect(decided).toMatchObject({ ok: true, value: { status: 'rejected' } });
      expect(await statusOf(id)).toEqual({
        status: 'rejected',
        decided_by: tenant.approver,
        decision_note: 'แก้คำว่า "รักษา"',
      });
      expect((await outboxEvents(tenant.tenantId)).map((event) => event.event_type)).toEqual([
        'approval.requested',
        'approval.decided',
      ]);
    });

    it('refuses an invalid request with a chosen id without writing', async () => {
      const tenant = await newTenant();
      const id = uuidV7Generator.next<'ApprovalId'>();
      const result = await createApprovalsService({ uow, ids: uuidV7Generator, clock }).request({
        ...openInput(tenant.tenantId, { kind: 'Not A Kind' }),
        id,
      });
      expect(result.ok ? undefined : result.error.code).toBe('VALIDATION_FAILED');
      expect(await statusOf(id)).toBeUndefined();
      expect(await auditActions(tenant.tenantId)).toEqual([]);
    });
  });
});
