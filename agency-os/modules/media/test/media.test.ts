/** The Media Engine against PostgreSQL 17: guardrails, kill switch, proposals, RLS and audit. */
import {
  createApprovalsService,
  createKyselyApprovalsUnitOfWork,
  type ApprovalId,
} from '@agency-os/approvals';
import { verifyAuditChain } from '@agency-os/audit';
import { createDatabase, withAccessScope, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId, type UserId } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createMediaService, type MediaService } from '../src/application/media-service.js';
import type { BrandSource, PerformanceSource } from '../src/application/ports.js';
import {
  MEDIA_PROPOSAL_KIND,
  type BudgetProposal,
  type ProposalInput,
} from '../src/domain/budget-proposal.js';
import type { GuardrailSettingsInput } from '../src/domain/guardrails.js';
import type { BrandId } from '../src/domain/ids.js';
import type { CampaignDay, DateRange } from '../src/domain/performance.js';
import { createKyselyMediaUnitOfWork, toProposal } from '../src/infrastructure/kysely-media.js';

const { adminUrl, appUrl } = inject('postgres');
const ids = uuidV7Generator;
const NOW = '2026-12-02T03:00:00.000Z';
const ASOF = '2026-12-01';
const DAY_MS = 86_400_000;

interface Ref {
  tenantId: TenantId;
  brandId: BrandId;
  owner: UserId;
  approver: UserId;
}

const SETTINGS: GuardrailSettingsInput = {
  maxChangeBp: 3_000,
  proposalValidityDays: 3,
  spendCaps: [{ currency: 'THB', dailyCapMinor: 50_000, monthlyCapMinor: 1_500_000 }],
  allowedCampaignIds: ['111', '222'],
};

const INPUT: ProposalInput = {
  changes: [
    { campaignId: '111', currentDailyBudgetMinor: 10_000, proposedDailyBudgetMinor: 12_000 },
  ],
  rationale: 'CPL ของแคมเปญ 111 ลดลง 37.5% เทียบสัปดาห์ก่อน เพิ่มงบ 20%',
};

function day(campaignId: string, spendMinor: number, leads: number, date = ASOF): CampaignDay {
  return {
    date,
    campaignId,
    campaignName: `Campaign ${campaignId}`,
    currency: 'THB',
    spendMinor,
    leads,
    purchases: 0,
    purchaseValueMinor: 0,
  };
}

const ROWS = [day('111', 70_000, 7), day('222', 140_000, 10), day('111', 80_000, 4, '2026-11-20')];

async function newBrand(): Promise<Ref> {
  const tenantId = ids.next<'TenantId'>();
  const brandId = ids.next<'BrandId'>();
  const owner = ids.next<'UserId'>();
  const approver = ids.next<'UserId'>();
  const suffix = randomBytes(5).toString('hex');
  await withClient(adminUrl, async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
      tenantId,
      `md-${suffix}`,
    ]);
    await client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'Brand',
    ]);
    for (const [id, name] of [
      [owner, 'owner'],
      [approver, 'approver'],
    ] as const) {
      await client.query(
        'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)',
        [id, `idp|${suffix}-${name}`, `${suffix}-${name}@example.com`, name],
      );
    }
  });
  return { tenantId, brandId, owner, approver };
}

const admin = <T>(sql: string, params: unknown[]) =>
  withClient(adminUrl, async (client) => (await client.query<T & object>(sql, params)).rows);

const auditOf = (tenantId: TenantId) =>
  admin<{ action: string; metadata: Record<string, unknown> }>(
    'SELECT action, metadata FROM core.audit_events WHERE tenant_id = $1 ORDER BY seq',
    [tenantId],
  );

const outboxOf = (tenantId: TenantId) =>
  admin<{ event_type: string; payload: Record<string, unknown> }>(
    'SELECT event_type, payload FROM core.outbox_events WHERE tenant_id = $1 ORDER BY created_at, id',
    [tenantId],
  );

const approvalOf = (id: string) =>
  admin<{
    kind: string;
    status: string;
    subject_type: string;
    subject_id: string;
    decided_by: string | null;
    expires_at: Date | null;
    payload: Record<string, unknown>;
  }>(
    'SELECT kind, status, subject_type, subject_id, decided_by, expires_at, payload FROM core.approval_requests WHERE id = $1',
    [id],
  ).then((rows) => rows[0]);

function value<T>(result: { ok: true; value: T } | { ok: false; error: Error }): T {
  if (!result.ok) throw result.error;
  return result.value;
}

describe('media (PostgreSQL)', () => {
  let db: Database;
  let service: MediaService;
  const clock = new ManualClock(NOW);
  const known = new Set<string>();
  const rows = new Map<string, { rows: CampaignDay[]; complete: boolean }>();
  const requested: DateRange[] = [];
  const brands: BrandSource = { brandExists: (ref) => Promise.resolve(known.has(ref.brandId)) };
  const performance: PerformanceSource = {
    campaignDays(ref, range) {
      requested.push(range);
      return Promise.resolve(rows.get(ref.brandId) ?? { rows: [], complete: true });
    },
  };

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'media-tests',
      maxConnections: 6,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    service = createMediaService({
      uow: createKyselyMediaUnitOfWork({ db, ids, clock }),
      brands,
      performance,
      ids,
      clock,
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  async function brand(configured = true): Promise<Ref> {
    clock.set(NOW);
    const ref = await newBrand();
    known.add(ref.brandId);
    rows.set(ref.brandId, { rows: ROWS, complete: true });
    if (configured) {
      value(await service.updateGuardrails({ ...ref, settings: SETTINGS, userId: ref.owner }));
    }
    return ref;
  }

  const drafting = (ref: Ref, input: ProposalInput = INPUT) => ({
    tenantId: ref.tenantId,
    brandId: ref.brandId,
    windowDays: 7 as const,
    input,
    actor: { type: 'user' as const, id: ref.owner },
  });

  const at = (ref: Ref, proposal: BudgetProposal) => ({
    tenantId: ref.tenantId,
    brandId: ref.brandId,
    proposalId: proposal.id,
  });

  async function submitted(ref: Ref): Promise<BudgetProposal> {
    const draft = value(await service.draftProposal(drafting(ref))).proposal;
    return value(
      await service.submitProposal({ ...at(ref, draft), actor: { type: 'user', id: ref.owner } }),
    ).proposal;
  }

  describe('guardrails', () => {
    it('starts unconfigured, then saves settings and caps, audited and announced by id', async () => {
      const ref = await brand(false);
      expect(value(await service.getGuardrails(ref))).toMatchObject({
        configured: false,
        spendCaps: [],
        allowedCampaignIds: [],
        killSwitch: { state: 'active', reason: null },
      });

      const saved = value(
        await service.updateGuardrails({ ...ref, settings: SETTINGS, userId: ref.owner }),
      );
      expect(saved).toMatchObject({
        configured: true,
        maxChangeBp: 3_000,
        proposalValidityDays: 3,
        spendCaps: SETTINGS.spendCaps,
        allowedCampaignIds: ['111', '222'],
        settingsUpdatedBy: ref.owner,
      });
      expect(value(await service.getGuardrails(ref))).toEqual(saved);

      // Replacing the caps drops a currency and adds another.
      const changed = value(
        await service.updateGuardrails({
          ...ref,
          settings: {
            ...SETTINGS,
            spendCaps: [{ currency: 'USD', dailyCapMinor: 1_000, monthlyCapMinor: 30_000 }],
          },
          userId: ref.owner,
        }),
      );
      expect(changed.spendCaps).toEqual([
        { currency: 'USD', dailyCapMinor: 1_000, monthlyCapMinor: 30_000 },
      ]);
      // Saving the same settings again writes nothing.
      value(
        await service.updateGuardrails({
          ...ref,
          settings: { ...SETTINGS, spendCaps: changed.spendCaps },
          userId: ref.owner,
        }),
      );

      const audit = await auditOf(ref.tenantId);
      expect(audit.map((event) => event.action)).toEqual([
        'media.guardrails_updated',
        'media.guardrails_updated',
      ]);
      expect(audit[0]?.metadata).toMatchObject({
        brandId: ref.brandId,
        fields: ['proposalValidityDays', 'spendCaps', 'allowedCampaignIds'],
        spendCaps: SETTINGS.spendCaps,
      });
      expect(await outboxOf(ref.tenantId)).toEqual([
        { event_type: 'media.guardrails_updated', payload: { brandId: ref.brandId } },
        { event_type: 'media.guardrails_updated', payload: { brandId: ref.brandId } },
      ]);
    });

    it('refuses invalid settings and unknown brands', async () => {
      const ref = await brand(false);
      expect(
        await service.updateGuardrails({
          ...ref,
          settings: { ...SETTINGS, maxChangeBp: 0 },
          userId: ref.owner,
        }),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
      const stranger = { ...ref, brandId: ids.next<'BrandId'>() };
      for (const result of [
        await service.getGuardrails(stranger),
        await service.updateGuardrails({ ...stranger, settings: SETTINGS, userId: ref.owner }),
        await service.setKillSwitch({
          ...stranger,
          state: 'stopped',
          reason: 'overspend',
          userId: ref.owner,
        }),
        await service.performance({ ...stranger, windowDays: 7 }),
        await service.previewProposal({ ...drafting(stranger) }),
        await service.draftProposal(drafting(stranger)),
        await service.listProposals({ ...stranger, limit: 10 }),
      ]) {
        expect(result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
      }
    });
  });

  describe('kill switch', () => {
    it('stops a brand nobody has set up, records who, when and why, and resumes', async () => {
      const ref = await brand(false);
      const stopped = value(
        await service.setKillSwitch({
          ...ref,
          state: 'stopped',
          reason: 'client_request',
          userId: ref.approver,
        }),
      );
      expect(stopped).toMatchObject({
        configured: false,
        killSwitch: {
          state: 'stopped',
          reason: 'client_request',
          changedBy: ref.approver,
          changedAt: new Date(NOW),
        },
      });
      expect(
        await service.setKillSwitch({
          ...ref,
          state: 'stopped',
          reason: 'overspend',
          userId: ref.owner,
        }),
      ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
      expect(
        await service.setKillSwitch({
          ...ref,
          state: 'active',
          reason: 'overspend',
          userId: ref.owner,
        }),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });

      const resumed = value(
        await service.setKillSwitch({
          ...ref,
          state: 'active',
          reason: 'issue_resolved',
          userId: ref.owner,
        }),
      );
      expect(resumed.killSwitch).toMatchObject({ state: 'active', reason: 'issue_resolved' });

      expect(await auditOf(ref.tenantId)).toMatchObject([
        { action: 'media.kill_switch_stopped', metadata: { reason: 'client_request' } },
        { action: 'media.kill_switch_resumed', metadata: { reason: 'issue_resolved' } },
      ]);
      expect((await outboxOf(ref.tenantId)).map((event) => event.event_type)).toEqual([
        'media.kill_switch_stopped',
        'media.kill_switch_resumed',
      ]);
    });

    it('keeps settings when the switch flips', async () => {
      const ref = await brand();
      const stopped = value(
        await service.setKillSwitch({
          ...ref,
          state: 'stopped',
          reason: 'overspend',
          userId: ref.owner,
        }),
      );
      expect(stopped).toMatchObject({ configured: true, spendCaps: SETTINGS.spendCaps });
    });
  });

  describe('performance', () => {
    it('reads the windows ending yesterday in Bangkok, with the guardrails', async () => {
      const ref = await brand();
      requested.length = 0;
      const report = value(await service.performance({ ...ref, windowDays: 7 }));
      expect(requested).toEqual([{ from: '2026-11-18', to: ASOF }]);
      expect(report.view).toMatchObject({ asOf: ASOF, windowDays: 7 });
      expect(report.view.campaigns.map((c) => [c.campaignId, c.current.cplMinor])).toEqual([
        ['222', 14_000],
        ['111', 10_000],
      ]);
      expect(report.guardrails.allowedCampaignIds).toEqual(['111', '222']);
    });

    it('passes an invalid analytics row on as a validation failure', async () => {
      const ref = await brand();
      rows.set(ref.brandId, { rows: [day('111', -1, 0)], complete: true });
      expect(await service.performance({ ...ref, windowDays: 7 })).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
      expect(await service.previewProposal(drafting(ref))).toMatchObject({ ok: false });
      expect(await service.draftProposal(drafting(ref))).toMatchObject({ ok: false });
    });
  });

  describe('proposals', () => {
    it('previews without saving: resolved changes, projections and violations', async () => {
      const ref = await brand();
      const preview = value(
        await service.previewProposal({
          ...drafting(ref, {
            ...INPUT,
            changes: [
              {
                campaignId: '111',
                currentDailyBudgetMinor: 10_000,
                proposedDailyBudgetMinor: 20_000,
              },
            ],
          }),
        }),
      );
      expect(preview.assessment.violations).toEqual([
        { code: 'max_change_exceeded', campaignId: '111', limit: 3_000, actual: 10_000 },
      ]);
      expect(preview.assessment.projections[0]).toMatchObject({
        currency: 'THB',
        proposedDailyMinor: 20_000,
        otherCampaignsDailyMinor: 20_000,
      });
      expect(value(await service.listProposals({ ...ref, limit: 10 })).items).toEqual([]);
      expect(
        await service.previewProposal(drafting(ref, { ...INPUT, rationale: '' })),
      ).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
    });

    it('drafts, edits, submits, approves and records a manual application, audited by id', async () => {
      const ref = await brand();
      const draft = value(await service.draftProposal(drafting(ref))).proposal;
      expect(draft).toMatchObject({
        status: 'draft',
        windowDays: 7,
        changes: [
          {
            campaignId: '111',
            campaignName: 'Campaign 111',
            currency: 'THB',
            deltaMinor: 2_000,
            changeBp: 2_000,
          },
        ],
        createdBy: { type: 'user', id: ref.owner },
      });
      expect(draft.snapshot.campaigns).toHaveLength(2);

      const edited = value(
        await service.updateProposal({
          ...drafting(ref, {
            changes: [
              {
                campaignId: '111',
                currentDailyBudgetMinor: 10_000,
                proposedDailyBudgetMinor: 11_000,
              },
              {
                campaignId: '222',
                currentDailyBudgetMinor: 20_000,
                proposedDailyBudgetMinor: 18_000,
              },
            ],
            rationale: 'ย้ายงบจาก 222 (CPL สูงกว่า) ไป 111',
          }),
          proposalId: draft.id,
        }),
      ).proposal;
      expect(edited.changes.map((c) => [c.campaignId, c.deltaMinor])).toEqual([
        ['111', 1_000],
        ['222', -2_000],
      ]);
      const found = value(await service.getProposal(at(ref, draft)));
      expect(found.proposal).toEqual(edited);
      expect(found.killSwitch.state).toBe('active');

      clock.advance(60_000);
      const pending = value(
        await service.submitProposal({ ...at(ref, draft), actor: { type: 'user', id: ref.owner } }),
      ).proposal;
      const approvalId = pending.submission?.approvalId ?? '';
      expect(pending).toMatchObject({
        status: 'pending_approval',
        submission: { expiresAt: new Date(clock.now().getTime() + 3 * DAY_MS) },
      });
      expect(await approvalOf(approvalId)).toMatchObject({
        kind: MEDIA_PROPOSAL_KIND,
        status: 'pending',
        subject_type: 'media_budget_proposal',
        subject_id: draft.id,
        expires_at: pending.submission?.expiresAt,
        payload: {
          proposalId: draft.id,
          campaigns: 2,
          currencies: ['THB'],
          windowDays: 7,
          asOf: ASOF,
        },
      });
      // A submitted proposal can no longer be edited or deleted.
      expect(
        await service.updateProposal({ ...drafting(ref), proposalId: draft.id }),
      ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
      expect(
        await service.deleteProposal({ ...at(ref, draft), actor: { type: 'user', id: ref.owner } }),
      ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

      const approved = value(
        await service.approveProposal({ ...at(ref, draft), userId: ref.approver, note: 'อนุมัติ' }),
      ).proposal;
      expect(approved.decision).toMatchObject({
        outcome: 'approved',
        by: ref.approver,
        note: 'อนุมัติ',
      });
      expect(await approvalOf(approvalId)).toMatchObject({
        status: 'approved',
        decided_by: ref.approver,
      });

      const applied = value(
        await service.markApplied({
          ...at(ref, draft),
          userId: ref.owner,
          note: 'ปรับงบใน Ads Manager แล้วตามข้อเสนอ',
        }),
      ).proposal;
      expect(applied).toMatchObject({
        status: 'applied_manually',
        application: { by: ref.owner, note: 'ปรับงบใน Ads Manager แล้วตามข้อเสนอ' },
      });

      const audit = await auditOf(ref.tenantId);
      expect(audit.map((event) => event.action)).toEqual([
        'media.guardrails_updated',
        'media.proposal_drafted',
        'media.proposal_updated',
        'approval.requested',
        'media.proposal_submitted',
        'approval.approved',
        'media.proposal_approved',
        'media.proposal_applied',
      ]);
      // The rationale and notes are free text: never in audit metadata.
      const serialized = JSON.stringify(audit);
      expect(serialized).not.toContain('ย้ายงบ');
      expect(serialized).not.toContain('Ads Manager');
      expect(audit.find((e) => e.action === 'media.proposal_approved')?.metadata).toMatchObject({
        proposalId: draft.id,
        changes: [
          { campaignId: '111', currentDailyBudgetMinor: 10_000, proposedDailyBudgetMinor: 11_000 },
          { campaignId: '222', currentDailyBudgetMinor: 20_000, proposedDailyBudgetMinor: 18_000 },
        ],
      });
      const events = (await outboxOf(ref.tenantId)).filter((e) =>
        e.event_type.startsWith('media.proposal'),
      );
      expect(events).toEqual([
        {
          event_type: 'media.proposal_submitted',
          payload: { proposalId: draft.id, brandId: ref.brandId, approvalId },
        },
        {
          event_type: 'media.proposal_approved',
          payload: { proposalId: draft.id, brandId: ref.brandId, approvalId },
        },
        {
          event_type: 'media.proposal_applied',
          payload: { proposalId: draft.id, brandId: ref.brandId, approvalId },
        },
      ]);

      const chain = await withAccessScope(db, { tenantId: ref.tenantId }, (trx) =>
        verifyAuditChain(trx, ref.tenantId),
      );
      expect(chain).toMatchObject({ ok: true });
    });

    it('refuses drafts that break a guardrail or come while the kill switch is stopped', async () => {
      const ref = await brand();
      expect(
        await service.draftProposal(
          drafting(ref, {
            ...INPUT,
            changes: [
              {
                campaignId: '999',
                currentDailyBudgetMinor: 1_000,
                proposedDailyBudgetMinor: 1_100,
              },
            ],
          }),
        ),
      ).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT', details: { reason: 'guardrail_violation' } },
      });
      value(
        await service.setKillSwitch({
          ...ref,
          state: 'stopped',
          reason: 'overspend',
          userId: ref.owner,
        }),
      );
      expect(await service.draftProposal(drafting(ref))).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT', details: { reason: 'kill_switch_stopped' } },
      });
      expect(await service.draftProposal(drafting(ref, { ...INPUT, changes: [] }))).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
      const unconfigured = await brand(false);
      expect(await service.draftProposal(drafting(unconfigured))).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT' },
      });
      expect(value(await service.listProposals({ ...ref, limit: 10 })).killSwitch.state).toBe(
        'stopped',
      );
    });

    it('refuses to submit or approve once the kill switch is stopped, but lets a person reject', async () => {
      const ref = await brand();
      const draft = value(await service.draftProposal(drafting(ref))).proposal;
      const pending = await submitted(ref);
      value(
        await service.setKillSwitch({
          ...ref,
          state: 'stopped',
          reason: 'performance_drop',
          userId: ref.owner,
        }),
      );
      expect(
        await service.submitProposal({ ...at(ref, draft), actor: { type: 'user', id: ref.owner } }),
      ).toMatchObject({ ok: false, error: { details: { reason: 'kill_switch_stopped' } } });
      expect(
        await service.approveProposal({ ...at(ref, pending), userId: ref.approver }),
      ).toMatchObject({ ok: false, error: { details: { reason: 'kill_switch_stopped' } } });
      const rejected = value(
        await service.rejectProposal({
          ...at(ref, pending),
          userId: ref.approver,
          note: 'หยุดโฆษณาก่อน',
        }),
      ).proposal;
      expect(rejected).toMatchObject({ status: 'rejected', decision: { outcome: 'rejected' } });
      expect(await approvalOf(pending.submission?.approvalId ?? '')).toMatchObject({
        status: 'rejected',
      });
      expect(
        await service.markApplied({ ...at(ref, pending), userId: ref.owner, note: 'x' }),
      ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    });

    it('re-checks the guardrails at approval: a tightened cap refuses it', async () => {
      const ref = await brand();
      const pending = await submitted(ref);
      value(
        await service.updateGuardrails({
          ...ref,
          settings: {
            ...SETTINGS,
            spendCaps: [{ currency: 'THB', dailyCapMinor: 1_000, monthlyCapMinor: 30_000 }],
          },
          userId: ref.owner,
        }),
      );
      expect(
        await service.approveProposal({ ...at(ref, pending), userId: ref.approver }),
      ).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT', details: { reason: 'guardrail_violation' } },
      });
    });

    it('expires a proposal at its deadline: readers see it, the next step writes it with its approval', async () => {
      const ref = await brand();
      const pending = await submitted(ref);
      const deadline = pending.submission?.expiresAt ?? new Date(0);
      clock.set(new Date(deadline.getTime() + 1_000));

      const seen = value(await service.getProposal(at(ref, pending)));
      expect(seen.proposal).toMatchObject({ status: 'expired', expiredAt: deadline });
      expect(
        value(await service.listProposals({ ...ref, status: 'expired', limit: 10 })).items,
      ).toHaveLength(1);
      expect(
        value(await service.listProposals({ ...ref, status: 'pending_approval', limit: 10 })).items,
      ).toEqual([]);

      expect(
        await service.approveProposal({ ...at(ref, pending), userId: ref.approver }),
      ).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT', details: { reason: 'proposal_expired' } },
      });
      expect(await approvalOf(pending.submission?.approvalId ?? '')).toMatchObject({
        status: 'expired',
      });
      const stored = await admin<{ status: string; expired_at: Date }>(
        'SELECT status, expired_at FROM media.budget_proposals WHERE id = $1',
        [pending.id],
      );
      expect(stored).toEqual([{ status: 'expired', expired_at: deadline }]);
      expect((await auditOf(ref.tenantId)).map((e) => e.action)).toContain(
        'media.proposal_expired',
      );
      expect((await outboxOf(ref.tenantId)).map((e) => e.event_type)).toContain(
        'media.proposal_expired',
      );
      // Once written, it stays expired.
      expect(
        await service.markApplied({ ...at(ref, pending), userId: ref.owner, note: 'x' }),
      ).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT' },
      });
    });

    it('expires an approved proposal nobody applied', async () => {
      const ref = await brand();
      const pending = await submitted(ref);
      value(await service.approveProposal({ ...at(ref, pending), userId: ref.approver }));
      clock.advance(4 * DAY_MS);
      expect(
        await service.markApplied({ ...at(ref, pending), userId: ref.owner, note: 'ช้าไป' }),
      ).toMatchObject({ ok: false, error: { details: { reason: 'proposal_expired' } } });
      expect(value(await service.getProposal(at(ref, pending))).proposal.status).toBe('expired');
    });

    it('deletes drafts, lists newest first with keyset pages and filters', async () => {
      const ref = await brand();
      const first = value(await service.draftProposal(drafting(ref))).proposal;
      const second = value(await service.draftProposal(drafting(ref))).proposal;
      const third = await submitted(ref);

      const page = value(await service.listProposals({ ...ref, limit: 2 }));
      expect(page.items.map((p) => p.id)).toEqual([third.id, second.id]);
      expect(page.nextBefore).toBe(second.id);
      const rest = value(
        await service.listProposals({ ...ref, limit: 2, before: page.nextBefore }),
      );
      expect(rest.items.map((p) => p.id)).toEqual([first.id]);
      expect(rest.nextBefore).toBeUndefined();
      expect(
        value(await service.listProposals({ ...ref, status: 'draft', limit: 10 })).items.map(
          (p) => p.id,
        ),
      ).toEqual([second.id, first.id]);
      expect(
        value(
          await service.listProposals({ ...ref, status: 'pending_approval', limit: 10 }),
        ).items.map((p) => p.id),
      ).toEqual([third.id]);
      expect(await service.listProposals({ ...ref, limit: 0 })).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });

      value(
        await service.deleteProposal({ ...at(ref, first), actor: { type: 'user', id: ref.owner } }),
      );
      expect(await service.getProposal(at(ref, first))).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
      expect(
        await service.deleteProposal({ ...at(ref, first), actor: { type: 'user', id: ref.owner } }),
      ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
      expect((await auditOf(ref.tenantId)).map((e) => e.action)).toContain(
        'media.proposal_deleted',
      );
    });

    it('answers NOT_FOUND for a proposal of another brand', async () => {
      const ref = await brand();
      const other = await brand();
      const draft = value(await service.draftProposal(drafting(ref))).proposal;
      const wrong = { ...at(other, draft) };
      expect(await service.getProposal(wrong)).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
      expect(
        await service.submitProposal({ ...wrong, actor: { type: 'user', id: other.owner } }),
      ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
      expect(await service.approveProposal({ ...wrong, userId: other.approver })).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
      expect(
        await service.updateProposal({ ...drafting(other), proposalId: draft.id }),
      ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
      expect(await service.markApplied({ ...wrong, userId: other.owner, note: 'x' })).toMatchObject(
        {
          ok: false,
          error: { code: 'NOT_FOUND' },
        },
      );
    });
  });

  describe('approvals', () => {
    it('refuses to decide a media.budget_proposal through the generic approvals route', async () => {
      const ref = await brand();
      const pending = await submitted(ref);
      const generic = createApprovalsService({
        uow: createKyselyApprovalsUnitOfWork(db, ids),
        ids,
        clock,
        moduleDecidedKinds: [MEDIA_PROPOSAL_KIND],
      });
      expect(
        await generic.decide({
          tenantId: ref.tenantId,
          approvalId: (pending.submission?.approvalId ?? '') as ApprovalId,
          decision: 'approve',
          decidedBy: ref.approver,
        }),
      ).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT', details: { reason: 'decided_in_module' } },
      });
    });
  });

  describe('database guarantees', () => {
    it('freezes a submitted proposal’s changes and deletes drafts only', async () => {
      const ref = await brand();
      const pending = await submitted(ref);
      const attempt = withAccessScope(db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .deleteFrom('media.budget_proposal_changes')
          .where('proposal_id', '=', pending.id)
          .execute(),
      );
      await expect(attempt).rejects.toThrow(/not a draft/);
      const deleted = await withAccessScope(db, { tenantId: ref.tenantId }, (trx) =>
        trx.deleteFrom('media.budget_proposals').where('id', '=', pending.id).executeTakeFirst(),
      );
      expect(deleted.numDeletedRows).toBe(0n);
    });

    it.each([
      [
        'a stop without a reason',
        "UPDATE media.guardrails SET kill_switch_state = 'stopped' WHERE brand_id = $1",
        /guardrails_kill_switch_reason_fits/,
      ],
      [
        'a resume reason on a stop',
        "UPDATE media.guardrails SET kill_switch_state = 'stopped', kill_switch_reason = 'issue_resolved', kill_switch_changed_at = now(), kill_switch_changed_by = settings_updated_by WHERE brand_id = $1",
        /guardrails_kill_switch_reason_fits/,
      ],
      [
        'a reason without who and when',
        "UPDATE media.guardrails SET kill_switch_state = 'stopped', kill_switch_reason = 'overspend' WHERE brand_id = $1",
        /guardrails_kill_switch_change_complete/,
      ],
      [
        'a monthly cap below the daily cap',
        'UPDATE media.spend_caps SET monthly_cap_minor = daily_cap_minor - 1 WHERE brand_id = $1',
        /spend_caps_monthly_range/,
      ],
      [
        'a change limit above 100%',
        'UPDATE media.guardrails SET max_change_bp = 10001 WHERE brand_id = $1',
        /guardrails_max_change_range/,
      ],
      [
        'a malformed campaign id',
        "UPDATE media.guardrails SET allowed_campaign_ids = '{act_1}' WHERE brand_id = $1",
        /guardrails_campaign_ids_valid/,
      ],
    ])('refuses %s', async (_name, statement, error) => {
      const ref = await brand();
      await expect(admin(statement, [ref.brandId])).rejects.toThrow(error);
    });

    it('refuses an approved proposal without a decision and changes whose delta does not add up', async () => {
      const ref = await brand();
      const draft = value(await service.draftProposal(drafting(ref))).proposal;
      await expect(
        admin("UPDATE media.budget_proposals SET status = 'approved' WHERE id = $1", [draft.id]),
      ).rejects.toThrow(/violates check constraint "budget_proposals_/);
      const pending = await submitted(ref);
      await expect(
        admin("UPDATE media.budget_proposals SET status = 'approved' WHERE id = $1", [pending.id]),
      ).rejects.toThrow(/budget_proposals_approved_by_a_person/);
      await expect(
        admin("UPDATE media.budget_proposals SET status = 'rejected' WHERE id = $1", [pending.id]),
      ).rejects.toThrow(/budget_proposals_rejected_decision/);
      await expect(
        admin(
          'UPDATE media.budget_proposal_changes SET delta_minor = delta_minor + 1 WHERE proposal_id = $1',
          [draft.id],
        ),
      ).rejects.toThrow(/budget_proposal_changes_delta_consistent/);
    });

    it('reads stored rows back defensively', async () => {
      const ref = await brand();
      const draft = value(await service.draftProposal(drafting(ref))).proposal;
      const [row] = await admin<Parameters<typeof toProposal>[0]>(
        `SELECT id, tenant_id, brand_id, status, window_days::text, performance_snapshot, projections, rationale,
                approval_id, submitted_at, submitted_by_type, submitted_by_id, expires_at, decision, decided_by,
                decided_at, decision_note, applied_by, applied_at, applied_note, expired_at, created_by_type,
                created_by_id, created_at, updated_at
           FROM media.budget_proposals WHERE id = $1`,
        [draft.id],
      );
      if (row === undefined) throw new Error('missing row');
      expect(toProposal(row, draft.changes).id).toBe(draft.id);
      expect(() => toProposal({ ...row, window_days: '28' }, [])).toThrow(/window/);
      expect(() => toProposal({ ...row, performance_snapshot: { windowDays: 7 } }, [])).toThrow(
        /snapshot/,
      );
      expect(() => toProposal({ ...row, projections: [{}] }, [])).toThrow(/projections/);
      expect(() => toProposal({ ...row, status: 'live' }, [])).toThrow(/status/);
      expect(() => toProposal({ ...row, created_by_type: 'robot' }, [])).toThrow(/actor/);
    });
  });
});
