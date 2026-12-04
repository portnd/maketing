/** Insight against PostgreSQL 17: evidence, findings, personas, the gate, freshness, RLS. */
import { createDatabase, type Database } from '@agency-os/db';
import { campaignCode as growthCampaignCode } from '@agency-os/growth';
import { AppError, uuidV7Generator, type TenantId, type UserId } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  createInsightService,
  INSIGHT_TENANT_PAGE,
  type InsightService,
} from '../src/application/insight-service.js';
import type { BrandModelFacts } from '@agency-os/onboarding/contract';
import type {
  BrandFacts,
  OwnedAudienceSource,
  PersonaLeadSource,
} from '../src/application/ports.js';
import { createInsightReadModels } from '../src/application/read-models.js';
import { addDays, bangkokDate, type BrandId } from '../src/domain/common.js';
import type { EvidenceInput } from '../src/domain/evidence.js';
import type { PersonaInput } from '../src/domain/persona.js';
import type { PlannerExportInput } from '../src/domain/planner-export.js';
import { campaignCode } from '../src/domain/persona-leads.js';
import {
  createInsightTenantDirectory,
  createKyselyInsightUnitOfWork,
  narrow,
  toEvidence,
  toFinding,
  toPersona,
  toPlannerExport,
} from '../src/infrastructure/kysely-insight.js';
import { createBrandFacts } from '../src/infrastructure/sources.js';

const { adminUrl, appUrl, relayUrl } = inject('postgres');
const ids = uuidV7Generator;
const NOW = '2026-12-03T03:00:00.000Z';
const DAY = 86_400_000;
const CHAT = { type: 'agent' as const, id: 'claude-chat:user-1' };

interface Ref {
  tenantId: TenantId;
  brandId: BrandId;
  reviewer: UserId;
}

const admin = <T>(sql: string, params: unknown[]) =>
  withClient(adminUrl, async (client) => (await client.query<T & object>(sql, params)).rows);

async function newBrand(tenantId?: TenantId): Promise<Ref> {
  const tenant = tenantId ?? ids.next<'TenantId'>();
  const brandId = ids.next<'BrandId'>();
  const reviewer = ids.next<'UserId'>();
  const suffix = randomBytes(5).toString('hex');
  await withClient(adminUrl, async (client) => {
    if (tenantId === undefined) {
      await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
        tenant,
        `in-${suffix}`,
      ]);
    }
    await client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenant,
      `Brand ${suffix}`,
    ]);
    await client.query(
      'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)',
      [reviewer, `idp|${suffix}`, `${suffix}@example.com`, 'Reviewer'],
    );
  });
  return { tenantId: tenant, brandId, reviewer };
}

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

function value<T>(result: { ok: true; value: T } | { ok: false; error: Error }): T {
  if (!result.ok) throw result.error;
  return result.value;
}

const evidence = (overrides: Partial<EvidenceInput> = {}): EvidenceInput => ({
  sourceType: 'pantip',
  method: 'chat_web',
  sourceUrl: `https://pantip.com/topic/${String(randomBytes(3).readUIntBE(0, 3))}`,
  excerpt: 'คนถามว่าซาวด์บาธที่บ้านปลอดภัยไหม และราคาเท่าไหร่',
  observedOn: '2026-12-01',
  ...overrides,
});

describe('insight (PostgreSQL)', () => {
  let db: Database;
  let relay: Database;
  let service: InsightService;
  const clock = new ManualClock(NOW);
  const brands = new Set<string>();
  /** Business models and service areas per brand; a brand not listed has the legacy playbook. */
  const models = new Map<string, BrandModelFacts>();
  const areas = new Map<string, readonly string[]>();
  let facts: BrandFacts;

  beforeAll(() => {
    const options = {
      applicationName: 'insight-tests',
      maxConnections: 6,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled' as const,
    };
    db = createDatabase({ connectionString: appUrl, ...options });
    relay = createDatabase({ connectionString: relayUrl, ...options });
    facts = createBrandFacts({
      getBrand: (ref) =>
        Promise.resolve(
          brands.has(ref.brandId)
            ? {
                ok: true as const,
                value: models.get(ref.brandId) ?? { businessModel: null, claimPacks: [] },
              }
            : { ok: false as const, error: new AppError('NOT_FOUND', 'no') },
        ),
      getApprovedProfile: (ref) => {
        const served = areas.get(ref.brandId);
        return Promise.resolve(
          served === undefined
            ? { ok: false as const, error: new AppError('NOT_FOUND', 'no approved profile') }
            : { ok: true as const, value: { profile: { serviceAreas: served } } },
        );
      },
    });
    service = createInsightService({
      uow: createKyselyInsightUnitOfWork({ db, ids, clock }),
      brands: facts,
      tenants: createInsightTenantDirectory(relay),
      ids,
      clock,
    });
  });

  afterAll(async () => {
    await db.destroy();
    await relay.destroy();
  });

  async function brand(tenantId?: TenantId): Promise<Ref> {
    const ref = await newBrand(tenantId);
    brands.add(ref.brandId);
    return ref;
  }

  /** Three evidence rows from two source types and a supported finding over them. */
  async function supportedFinding(ref: Ref, audience: 'b2c' | 'b2b' = 'b2c') {
    const rows = [
      value(await service.recordEvidence(ref, evidence(), CHAT)),
      value(await service.recordEvidence(ref, evidence(), CHAT)),
      value(
        await service.recordEvidence(
          ref,
          evidence({
            sourceType: 'search_console',
            method: 'first_party',
            sourceUrl: undefined,
            dataset: 'Search Console 90 days',
            metric: { label: 'impressions', value: 1200 },
          }),
          CHAT,
        ),
      ),
    ];
    const finding = value(
      await service.proposeFinding(
        ref,
        {
          kind: 'objection',
          audience,
          statement: 'กังวลเรื่องความปลอดภัยเมื่อมีคนมาที่บ้าน',
          evidenceIds: rows.map((row) => row.id),
        },
        CHAT,
      ),
    );
    return { rows, finding };
  }

  const personaInput = (findingIds: string[], overrides: Partial<PersonaInput> = {}) => ({
    name: 'คนทำงานที่เครียดสะสม',
    audience: 'b2c',
    description: 'ทำงานหนัก อยากพักผ่อนอย่างลึกที่บ้าน',
    leadGoal: 'booking_request',
    cta: 'จองเซสชันที่บ้าน',
    findingIds,
    ...overrides,
  });

  it('records de-identified evidence with audit and outbox, newest observation first', async () => {
    const ref = await brand();
    const first = value(
      await service.recordEvidence(
        ref,
        evidence({ excerpt: 'ลูกค้าโทร 081-234-5678 ถามราคา', observedOn: '2026-11-01' }),
        CHAT,
      ),
    );
    expect(first).toMatchObject({ excerpt: 'ลูกค้าโทร [redacted-phone] ถามราคา', redactedItems: 1 });
    const second = value(await service.recordEvidence(ref, evidence(), CHAT));
    expect(value(await service.listEvidence(ref, { limit: 10 })).map((row) => row.id)).toEqual([
      second.id,
      first.id,
    ]);
    expect(await service.listEvidence(ref, { sourceType: 'youtube', limit: 10 })).toEqual({
      ok: true,
      value: [],
    });
    expect(await auditOf(ref.tenantId)).toContainEqual({
      action: 'insight.evidence_recorded',
      metadata: {
        evidenceId: first.id,
        brandId: ref.brandId,
        sourceType: 'pantip',
        method: 'chat_web',
        redactedItems: 1,
      },
    });
    expect((await outboxOf(ref.tenantId)).map((row) => row.event_type)).toContain(
      'insight.evidence_recorded',
    );
    expect(
      await service.recordEvidence(ref, evidence({ excerpt: 'จาก @someone' }), CHAT),
    ).toMatchObject({ ok: false, error: { details: { reason: 'personal_data_in_evidence' } } });
    const stranger = { ...ref, brandId: ids.next<'BrandId'>() };
    expect(await service.recordEvidence(stranger, evidence(), CHAT)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await service.listEvidence(stranger, { limit: 10 })).toMatchObject({ ok: false });
    expect(await service.listEvidence(ref, { limit: 0 })).toMatchObject({
      ok: false,
      error: { details: { field: 'limit' } },
    });
  });

  it('summarises the brand’s evidence per source type and says which cited ids it has', async () => {
    const ref = await brand();
    const other = await brand(ref.tenantId);
    const pantip = value(await service.recordEvidence(ref, evidence(), CHAT));
    value(await service.recordEvidence(ref, evidence(), CHAT));
    const own = value(
      await service.recordEvidence(
        ref,
        evidence({
          sourceType: 'search_console',
          method: 'first_party',
          sourceUrl: undefined,
          dataset: 'Search Console 90 days',
        }),
        CHAT,
      ),
    );
    const foreign = value(await service.recordEvidence(other, evidence(), CHAT));
    expect(value(await service.evidenceSummary(ref))).toEqual({
      total: 3,
      bySourceType: [
        { sourceType: 'pantip', count: 2 },
        { sourceType: 'search_console', count: 1 },
      ],
    });
    expect(value(await service.evidenceSummary(await brand()))).toEqual({
      total: 0,
      bySourceType: [],
    });
    const known = value(
      await service.knownEvidence(ref, [own.id, foreign.id, pantip.id.toUpperCase()]),
    );
    expect([...known].sort()).toEqual([own.id, pantip.id].sort());
    expect(value(await service.knownEvidence(ref, []))).toEqual([]);
    expect(await service.knownEvidence(ref, ['nope'])).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(
      await service.knownEvidence(
        ref,
        Array.from({ length: 201 }, () => ids.next<'EvidenceId'>()),
      ),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(await service.evidenceSummary({ ...ref, brandId: ids.next<'BrandId'>() })).toMatchObject(
      { ok: false, error: { code: 'NOT_FOUND' } },
    );
  });

  it('proposes findings on the brand’s own evidence and computes their strength', async () => {
    const ref = await brand();
    const other = await brand(ref.tenantId);
    const foreign = value(await service.recordEvidence(other, evidence(), CHAT));
    const own = value(await service.recordEvidence(ref, evidence(), CHAT));
    expect(
      await service.proposeFinding(
        ref,
        { kind: 'desire', statement: 'อยากรู้ราคาชัดเจน', evidenceIds: [own.id, foreign.id] },
        CHAT,
      ),
    ).toMatchObject({ ok: false, error: { details: { field: 'evidenceIds' } } });
    const weak = value(
      await service.proposeFinding(
        ref,
        { kind: 'desire', statement: 'อยากรู้ราคาชัดเจน', evidenceIds: [own.id] },
        CHAT,
      ),
    );
    expect(weak.strength).toEqual({
      evidence: 1,
      sourceTypes: 1,
      newestObservedOn: '2026-12-01',
      label: 'weak',
    });
    const more = [
      value(await service.recordEvidence(ref, evidence(), CHAT)),
      value(
        await service.recordEvidence(
          ref,
          evidence({ sourceType: 'serp', sourceUrl: 'https://www.google.com/search?q=sound+bath' }),
          CHAT,
        ),
      ),
    ];
    const added = value(
      await service.addFindingEvidence(ref, weak.id, [...more.map((row) => row.id), own.id], CHAT),
    );
    expect(added.evidenceIds).toHaveLength(3);
    expect(added.strength.label).toBe('supported');
    expect(await service.addFindingEvidence(ref, weak.id, [foreign.id], CHAT)).toMatchObject({
      ok: false,
      error: { details: { field: 'evidenceIds' } },
    });
    expect(await service.addFindingEvidence(ref, ids.next(), [own.id], CHAT)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await service.addFindingEvidence(ref, 'nope', [own.id], CHAT)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await service.addFindingEvidence(ref, weak.id, ['x'], CHAT)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    const listed = value(await service.listFindings(ref, { limit: 10 }));
    expect(listed).toHaveLength(1);
    expect(listed[0]?.strength.label).toBe('supported');
    expect(value(await service.listFindings(ref, { kind: 'channel', limit: 10 }))).toEqual([]);
    expect(
      await service.proposeFinding(
        ref,
        { kind: 'pain_point', statement: 'ผู้ป่วยไมเกรนเรื้อรัง', evidenceIds: [own.id] },
        CHAT,
      ),
    ).toMatchObject({ ok: false, error: { details: { reason: 'health_condition_segmentation' } } });
    expect(await auditOf(ref.tenantId)).toContainEqual(
      expect.objectContaining({ action: 'insight.finding_evidence_added' }),
    );
  });

  it("follows the brand's playbook: its conversions, and the health guard only with health_wellness", async () => {
    const ref = await brand();
    models.set(ref.brandId, { businessModel: 'quote_project', claimPacks: ['financial_return'] });
    const { finding } = await supportedFinding(ref);
    const solar = value(
      await service.proposePersona(
        ref,
        personaInput([finding.id], {
          name: 'เจ้าของบ้านที่ค่าไฟสูง',
          description: 'บ้านเดี่ยวในลำปาง ค่าไฟเดือนละหลายพันบาท',
          leadGoal: 'quote_request',
          cta: 'นัดสำรวจหน้างานฟรี',
        }),
        CHAT,
        { submit: false },
      ),
    );
    expect(solar).toMatchObject({ leadGoal: 'quote_request', status: 'draft' });
    expect(
      await service.proposePersona(ref, personaInput([finding.id]), CHAT, { submit: false }),
    ).toMatchObject({ ok: false, error: { details: { field: 'leadGoal' } } });
    // No health_wellness pack: a statement naming a condition is not a health segment here.
    expect(
      await service.proposeFinding(
        ref,
        {
          kind: 'pain_point',
          statement: 'ผู้ป่วยไมเกรนเรื้อรังทำงานที่บ้าน',
          evidenceIds: [finding.evidenceIds[0] ?? ''],
        },
        CHAT,
      ),
    ).toMatchObject({ ok: true });
    const unknown = { ...ref, brandId: ids.next<'BrandId'>() };
    expect(
      await service.proposeFinding(
        unknown,
        { kind: 'channel', statement: 'x', evidenceIds: [] },
        CHAT,
      ),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('refuses a finding with more than 20 evidence rows once evidence is added', async () => {
    const ref = await brand();
    const rows = [];
    for (let i = 0; i < 21; i += 1)
      rows.push(value(await service.recordEvidence(ref, evidence(), CHAT)));
    const finding = value(
      await service.proposeFinding(
        ref,
        {
          kind: 'language',
          statement: 'ใช้คำว่าพักใจ',
          evidenceIds: rows.slice(0, 20).map((row) => row.id),
        },
        CHAT,
      ),
    );
    expect(
      await service.addFindingEvidence(ref, finding.id, [rows[20]?.id ?? ''], CHAT),
    ).toMatchObject({ ok: false, error: { details: { field: 'evidenceIds' } } });
  });

  it('takes a persona through confirmation with an insight.persona approval in its transaction', async () => {
    const ref = await brand();
    const { finding } = await supportedFinding(ref);
    const draft = value(
      await service.proposePersona(ref, personaInput([finding.id]), CHAT, { submit: false }),
    );
    expect(draft).toMatchObject({
      status: 'draft',
      strength: { label: 'supported', evidence: 3, sourceTypes: 2 },
      freshUntil: '2027-01-26',
      findings: [{ id: finding.id }],
    });
    const pending = value(await service.submitPersona(ref, draft.id, CHAT));
    expect(pending.status).toBe('pending_confirmation');
    const [approval] = await admin<{
      kind: string;
      status: string;
      subject_id: string;
      payload: Record<string, unknown>;
    }>('SELECT kind, status, subject_id, payload FROM core.approval_requests WHERE id = $1', [
      pending.openApprovalId,
    ]);
    expect(approval).toEqual({
      kind: 'insight.persona',
      status: 'pending',
      subject_id: draft.id,
      payload: {
        personaId: draft.id,
        brandId: ref.brandId,
        name: draft.name,
        audience: 'b2c',
        leadGoal: 'booking_request',
        findings: 1,
        strength: 'supported',
      },
    });
    expect(await service.personaUse(ref, draft.id)).toEqual({
      usable: false,
      status: 'pending_confirmation',
    });
    expect(await service.submitPersona(ref, draft.id, CHAT)).toMatchObject({
      ok: false,
      error: { details: { reason: 'invalid_persona_transition' } },
    });

    clock.advance(DAY);
    const confirmed = value(
      await service.decidePersona(ref, draft.id, 'approve', ref.reviewer, 'ok'),
    );
    expect(confirmed).toMatchObject({
      status: 'confirmed',
      openApprovalId: null,
      decidedBy: ref.reviewer,
      lastConfirmedAt: clock.now(),
    });
    const [decided] = await admin<{ status: string; decided_by: string }>(
      'SELECT status, decided_by FROM core.approval_requests WHERE id = $1',
      [pending.openApprovalId],
    );
    expect(decided).toEqual({ status: 'approved', decided_by: ref.reviewer });
    expect(await service.personaUse(ref, draft.id)).toEqual({
      usable: true,
      name: draft.name,
      audience: 'b2c',
    });
    expect(await service.decidePersona(ref, draft.id, 'approve', ref.reviewer)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(value(await service.getPersona(ref, draft.id)).status).toBe('confirmed');
    expect(value(await service.listPersonas(ref, { status: 'confirmed', limit: 10 }))).toHaveLength(
      1,
    );
    const actions = (await auditOf(ref.tenantId)).map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'insight.persona_proposed',
        'insight.persona_submitted',
        'approval.requested',
        'approval.approved',
        'insight.persona_confirmed',
      ]),
    );
    expect((await outboxOf(ref.tenantId)).map((row) => row.event_type)).toContain(
      'insight.persona_confirmed',
    );
  });

  it('proposes and submits in one step, and rejects or retires', async () => {
    const ref = await brand();
    const { finding } = await supportedFinding(ref);
    const pending = value(
      await service.proposePersona(ref, personaInput([finding.id]), CHAT, { submit: true }),
    );
    expect(pending.status).toBe('pending_confirmation');
    const rejected = value(
      await service.decidePersona(ref, pending.id, 'reject', ref.reviewer, 'ยังกว้างไป'),
    );
    expect(rejected.status).toBe('rejected');
    const retired = value(await service.retirePersona(ref, pending.id, CHAT));
    expect(retired).toMatchObject({ status: 'retired', retiredAt: clock.now() });
    expect(await service.retirePersona(ref, pending.id, CHAT)).toMatchObject({ ok: false });
    expect(await service.personaUse(ref, pending.id)).toEqual({ usable: false, status: 'retired' });
  });

  it('refuses personas on unknown, foreign or other-audience findings and health segmentation', async () => {
    const ref = await brand();
    const { finding } = await supportedFinding(ref, 'b2b');
    expect(
      await service.proposePersona(ref, personaInput([ids.next()]), CHAT, { submit: false }),
    ).toMatchObject({
      ok: false,
      error: { details: { field: 'findingIds' } },
    });
    expect(
      await service.proposePersona(ref, personaInput([finding.id]), CHAT, { submit: false }),
    ).toMatchObject({
      ok: false,
      error: { details: { reason: 'finding_audience_mismatch' } },
    });
    expect(
      await service.proposePersona(
        ref,
        personaInput([finding.id], { name: 'คนเป็นโรคเครียด' }),
        CHAT,
        {
          submit: false,
        },
      ),
    ).toMatchObject({ ok: false, error: { details: { reason: 'health_condition_segmentation' } } });
    expect(
      await service.proposePersona(
        { ...ref, brandId: ids.next<'BrandId'>() },
        personaInput([finding.id]),
        CHAT,
        {
          submit: false,
        },
      ),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('refuses to submit on stale evidence and saves nothing when proposing with submit', async () => {
    const ref = await brand();
    const old = value(
      await service.recordEvidence(ref, evidence({ observedOn: '2026-08-01' }), CHAT),
    );
    const finding = value(
      await service.proposeFinding(
        ref,
        { kind: 'trigger', statement: 'ช่วงปีใหม่', evidenceIds: [old.id] },
        CHAT,
      ),
    );
    expect(
      await service.proposePersona(ref, personaInput([finding.id]), CHAT, { submit: true }),
    ).toMatchObject({
      ok: false,
      error: { details: { reason: 'needs_fresh_evidence' } },
    });
    expect(value(await service.listPersonas(ref, { limit: 10 }))).toEqual([]);
  });

  it('turns confirmed personas stale at the weekly re-check and re-confirms them on fresh evidence', async () => {
    const recheckClock = new ManualClock(NOW);
    const local = createInsightService({
      uow: createKyselyInsightUnitOfWork({ db, ids, clock: recheckClock }),
      brands: facts,
      tenants: createInsightTenantDirectory(relay),
      ids,
      clock: recheckClock,
    });
    const ref = await brand();
    const { finding } = await supportedFinding(ref);
    const pending = value(
      await local.proposePersona(ref, personaInput([finding.id]), CHAT, { submit: true }),
    );
    value(await local.decidePersona(ref, pending.id, 'approve', ref.reviewer));

    expect(await local.recheckTenant(ref.tenantId)).toEqual({ checked: 1, stale: 0 });
    expect((await local.listRecheckTenants()).tenantIds).toContain(ref.tenantId);

    recheckClock.advance(9 * 7 * DAY);
    expect(await local.recheckTenant(ref.tenantId)).toEqual({ checked: 1, stale: 1 });
    const stale = value(await local.getPersona(ref, pending.id));
    expect(stale).toMatchObject({ status: 'stale', staleSince: recheckClock.now() });
    expect(await local.personaUse(ref, pending.id)).toEqual({ usable: false, status: 'stale' });
    expect(await auditOf(ref.tenantId)).toContainEqual({
      action: 'insight.persona_stale',
      metadata: { personaId: pending.id, brandId: ref.brandId, newestObservedOn: '2026-12-01' },
    });
    expect(await local.submitPersona(ref, pending.id, CHAT)).toMatchObject({
      ok: false,
      error: { details: { reason: 'needs_fresh_evidence' } },
    });

    const fresh = value(
      await local.recordEvidence(ref, evidence({ observedOn: '2027-02-01' }), CHAT),
    );
    value(await local.addFindingEvidence(ref, finding.id, [fresh.id], CHAT));
    const reconfirming = value(await local.submitPersona(ref, pending.id, CHAT));
    expect(reconfirming.status).toBe('pending_confirmation');
    const [approval] = await admin<{ payload: Record<string, unknown> }>(
      'SELECT payload FROM core.approval_requests WHERE id = $1',
      [reconfirming.openApprovalId],
    );
    expect(approval?.payload).toMatchObject({ reconfirmation: true });
    const retired = value(await local.decidePersona(ref, pending.id, 'reject', ref.reviewer));
    expect(retired.status).toBe('retired');
  });

  it('pages the scheduler’s tenant list and fails closed without it', async () => {
    const directory = createInsightTenantDirectory(relay);
    // Seed one tenant with a confirmed persona so the list cannot be empty.
    const ref = await brand();
    const { finding } = await supportedFinding(ref);
    const pending = value(
      await service.proposePersona(ref, personaInput([finding.id]), CHAT, { submit: true }),
    );
    value(await service.decidePersona(ref, pending.id, 'approve', ref.reviewer));
    const page = await directory.withConfirmedPersonas({ limit: 1 });
    expect(page).toHaveLength(1);
    const first = page[0] ?? ('' as TenantId);
    const rest = await directory.withConfirmedPersonas({ after: first, limit: 1000 });
    expect(rest.every((id) => id > first)).toBe(true);
    const unscheduled = createInsightService({
      uow: createKyselyInsightUnitOfWork({ db, ids, clock }),
      brands: facts,
      ids,
      clock,
    });
    await expect(unscheduled.listRecheckTenants()).rejects.toThrow(/not configured/);
    const full = createInsightService({
      uow: createKyselyInsightUnitOfWork({ db, ids, clock }),
      brands: facts,
      tenants: {
        withConfirmedPersonas: () =>
          Promise.resolve(
            Array.from(
              { length: INSIGHT_TENANT_PAGE },
              (_, i) => `t-${String(i).padStart(4, '0')}` as TenantId,
            ),
          ),
      },
      ids,
      clock,
    });
    expect((await full.listRecheckTenants('t-0' as TenantId)).next).toBe('t-0199');
  });

  it('keeps every tenant’s research to itself', async () => {
    const ref = await brand();
    const intruder = await brand();
    const row = value(await service.recordEvidence(ref, evidence(), CHAT));
    const hijack = { tenantId: intruder.tenantId, brandId: ref.brandId };
    brands.add(ref.brandId);
    expect(value(await service.listEvidence(hijack, { limit: 10 }))).toEqual([]);
    expect(
      await service.proposeFinding(
        hijack,
        { kind: 'desire', statement: 'x', evidenceIds: [row.id] },
        CHAT,
      ),
    ).toMatchObject({ ok: false, error: { details: { field: 'evidenceIds' } } });
    expect(await service.getPersona(ref, 'not-a-uuid')).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await service.getPersona(ref, ids.next())).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await service.personaUse(ref, 'x')).toEqual({ usable: false, status: 'not_found' });
    expect(await service.personaUse(ref, ids.next())).toEqual({
      usable: false,
      status: 'not_found',
    });
    expect(await service.submitPersona(ref, ids.next(), CHAT)).toMatchObject({ ok: false });
    expect(await service.retirePersona(ref, ids.next(), CHAT)).toMatchObject({ ok: false });
    expect(await service.decidePersona(ref, ids.next(), 'approve', ref.reviewer)).toMatchObject({
      ok: false,
    });
  });

  it('builds the owned-audience read model from the owning modules’ data', async () => {
    const ref = await brand();
    const seen: { from: string; to: string }[] = [];
    const owned: OwnedAudienceSource = {
      searchQueries: (_ref, range) => {
        seen.push(range);
        return Promise.resolve([
          { query: 'sound bath ราคา', impressions: 300, clicks: 20 },
          { query: 'sound bath สาทร', impressions: 40, clicks: 2 },
          { query: 'sound bath 0812345678', impressions: 10, clicks: 0 },
        ]);
      },
      ga4Breakdown: () =>
        Promise.resolve({
          channels: [{ value: 'Organic Search', sessions: 10, keyEvents: 1 }],
          devices: [],
          landingPages: [],
        }),
      metaCampaigns: () =>
        Promise.resolve([
          {
            campaignName: 'Leads',
            impressions: 1,
            clicks: 1,
            leads: 1,
            spendMinor: 100,
            currency: 'THB',
          },
        ]),
      bookings: (r) =>
        Promise.resolve(
          r.brandId === ref.brandId
            ? {
                total: 7,
                services: [
                  { label: 'Sound bath at home', count: 5 },
                  { label: 'Couple session', count: 2 },
                ],
                areas: [{ label: 'Sathorn', count: 7 }],
                customerIds: ['a', 'a', 'b', 'c', 'c', null, 'd'],
              }
            : null,
        ),
      icp: () => Promise.resolve(null),
    };
    const models = createInsightReadModels({
      uow: createKyselyInsightUnitOfWork({ db, ids, clock: new ManualClock(NOW) }),
      brands: facts,
      owned,
      leads: {
        personaItems: () => Promise.resolve([]),
        contentCampaignDays: () => Promise.resolve([]),
        metaCampaignDays: () => Promise.resolve([]),
      },
      containsPersonalData: (text) => text.includes('0812345678'),
      clock: new ManualClock(NOW),
    });
    areas.set(ref.brandId, ['สาทร']);
    const audience = value(await models.ownedAudience(ref, 90));
    expect(seen).toEqual([{ from: '2026-09-04', to: '2026-12-02' }]);
    expect(audience).toMatchObject({
      from: '2026-09-04',
      to: '2026-12-02',
      searchConsole: {
        droppedForPersonalData: 1,
        intents: [
          { theme: 'price', queries: 1 },
          { theme: 'local', queries: 1 },
        ],
      },
      metaAds: { campaigns: [{ campaignName: 'Leads' }] },
      booking: {
        available: true,
        total: 7,
        services: [
          { label: 'Sound bath at home', count: 5 },
          { label: 'other', count: 2 },
        ],
        repeat: { identifiedCustomers: 4, repeatCustomers: 2, rate: 0.5 },
      },
      b2bIcp: null,
    });
    const other = await brand(ref.tenantId);
    const noProfile = value(await models.ownedAudience(other, 30));
    expect(noProfile.booking).toEqual({ available: false });
    // Without an approved profile there are no service areas: only near-me words are local.
    expect(noProfile.searchConsole.intents).toEqual([
      { theme: 'price', queries: 1, impressions: 300, clicks: 20 },
    ]);
    expect(await models.ownedAudience(ref, 6)).toMatchObject({
      ok: false,
      error: { details: { field: 'days' } },
    });
    expect(
      await models.ownedAudience({ ...ref, brandId: ids.next<'BrandId'>() }, 30),
    ).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('reports attributed leads per persona, with the growth module’s campaign codes', async () => {
    const ref = await brand();
    const { finding } = await supportedFinding(ref);
    const persona = value(
      await service.proposePersona(ref, personaInput([finding.id]), CHAT, { submit: false }),
    );
    const quiet = value(
      await service.proposePersona(
        ref,
        personaInput([finding.id], { name: 'พ่อแม่มือใหม่ที่อยากพัก' }),
        CHAT,
        {
          submit: false,
        },
      ),
    );
    const itemId = ids.next();
    expect(campaignCode(itemId)).toBe(growthCampaignCode(itemId));
    const windows: { start: Date; end: Date }[] = [];
    const leads: PersonaLeadSource = {
      personaItems: (_ref, window) => {
        windows.push(window);
        return Promise.resolve([
          { itemId, personaId: persona.id, publishedAt: new Date('2026-11-20T03:00:00Z') },
        ]);
      },
      contentCampaignDays: () =>
        Promise.resolve([
          { date: '2026-11-21', campaign: campaignCode(itemId), sessions: 40, keyEvents: 3 },
        ]),
      metaCampaignDays: () =>
        Promise.resolve([
          { date: '2026-11-22', campaignName: `Boost ${campaignCode(itemId)}`, leads: 2 },
        ]),
    };
    const models = createInsightReadModels({
      uow: createKyselyInsightUnitOfWork({ db, ids, clock }),
      brands: facts,
      owned: {} as OwnedAudienceSource,
      leads,
      containsPersonalData: () => false,
      clock: new ManualClock(NOW),
    });
    const report = value(await models.personaLeads(ref, 30));
    expect(windows[0]?.start.toISOString()).toBe('2026-11-03T17:00:00.000Z');
    expect(report).toEqual({
      from: '2026-11-04',
      to: '2026-12-03',
      attributionDays: 30,
      personas: [
        {
          personaId: persona.id,
          name: persona.name,
          status: 'draft',
          items: 1,
          sessions: 40,
          keyEvents: 3,
          metaLeads: 2,
          leads: 5,
        },
        {
          personaId: quiet.id,
          name: quiet.name,
          status: 'draft',
          items: 0,
          sessions: 0,
          keyEvents: 0,
          metaLeads: 0,
          leads: 0,
        },
      ],
    });
    expect(await models.personaLeads(ref, 181)).toMatchObject({ ok: false });
    expect(await models.personaLeads({ ...ref, brandId: ids.next<'BrandId'>() }, 30)).toMatchObject(
      {
        ok: false,
        error: { code: 'NOT_FOUND' },
      },
    );
  });

  it('propagates Brand Brain failures other than NOT_FOUND', async () => {
    const down = { ok: false as const, error: new AppError('INTERNAL', 'down') };
    const failing = createBrandFacts({
      getBrand: () => Promise.resolve(down),
      getApprovedProfile: () => Promise.resolve(down),
    });
    const anyRef = { tenantId: ids.next<'TenantId'>(), brandId: ids.next<'BrandId'>() };
    await expect(failing.brandExists(anyRef)).rejects.toThrow('down');
    await expect(failing.brandModel(anyRef)).rejects.toThrow('down');
    await expect(failing.serviceAreas(anyRef)).rejects.toThrow('down');
  });

  it('refuses to map stored values the code does not understand', () => {
    expect(() => narrow(['a'] as const, 'b', 'thing')).toThrow(/thing/);
    expect(() => narrow(['a'] as const, 1, 'thing')).toThrow(/thing/);
    const base = {
      id: ids.next(),
      tenant_id: ids.next(),
      brand_id: ids.next(),
      created_by_type: 'robot',
      created_by_id: 'x',
      created_at: new Date(NOW),
    };
    expect(() =>
      toEvidence({
        ...base,
        source_type: 'pantip',
        method: 'chat_web',
        source_url: null,
        dataset: null,
        excerpt: 'x',
        redacted_items: '0',
        metric_label: null,
        metric_value: null,
        recorded_by_type: 'robot',
        recorded_by_id: 'x',
        observed_on: '2026-12-01',
      }),
    ).toThrow(/actor type/);
    expect(() =>
      toFinding({ ...base, kind: 'gossip', audience: null, statement: 'x' }, []),
    ).toThrow(/finding kind/);
    expect(() =>
      toPersona(
        {
          ...base,
          created_by_type: 'user',
          name: 'n',
          audience: 'b2c',
          description: 'd',
          lead_goal: 'line_add',
          cta: 'c',
          status: 'zombie',
          open_approval_id: null,
          last_confirmed_at: null,
          decided_by: null,
          decided_at: null,
          stale_since: null,
          retired_at: null,
          updated_at: new Date(NOW),
        },
        [],
      ),
    ).toThrow(/persona status/);
  });

  describe('Keyword Planner exports (ADR 0045)', () => {
    const today = () => bangkokDate(clock.now());
    const plannerInput = (overrides: Partial<PlannerExportInput> = {}): PlannerExportInput => ({
      label: 'Seed keywords',
      exportedOn: today(),
      periodFrom: addDays(today(), -365),
      periodTo: addDays(today(), -1),
      locations: 'Thailand',
      language: 'Thai',
      rows: [
        { query: 'Sound Bath', shown: '1K – 10K' },
        { query: 'ซาวด์บาธ ที่บ้าน', shown: '10 – 100' },
      ],
      ...overrides,
    });

    it('keeps a submitted export pending behind an insight.planner_export approval', async () => {
      const ref = await brand();
      const submitted = value(await service.recordPlannerExport(ref, plannerInput(), CHAT));
      expect(submitted).toMatchObject({
        status: 'pending_approval',
        evidenceId: null,
        rowCount: 2,
        requestedBy: CHAT,
        rows: [
          { query: 'sound bath', shown: '1K – 10K', min: 1_000, max: 10_000 },
          { query: 'ซาวด์บาธ ที่บ้าน', shown: '10 – 100', min: 10, max: 100 },
        ],
      });
      const [approval] = await admin<{
        kind: string;
        status: string;
        subject_type: string;
        subject_id: string;
        payload: Record<string, unknown>;
      }>(
        'SELECT kind, status, subject_type, subject_id, payload FROM core.approval_requests WHERE id = $1',
        [submitted.openApprovalId],
      );
      expect(approval).toEqual({
        kind: 'insight.planner_export',
        status: 'pending',
        subject_type: 'planner_export',
        subject_id: submitted.id,
        payload: {
          plannerExportId: submitted.id,
          brandId: ref.brandId,
          label: 'Seed keywords',
          rows: 2,
          exportedOn: today(),
          periodFrom: submitted.periodFrom,
          periodTo: submitted.periodTo,
        },
      });
      // Pending is not demand, and no evidence exists yet.
      expect(value(await service.plannerVolumes(ref, ['sound bath']))).toEqual([]);
      expect(value(await service.listEvidence(ref, { limit: 10 }))).toEqual([]);
      expect(value(await service.listPlannerExports(ref, { limit: 10 }))).toEqual([
        expect.objectContaining({ id: submitted.id, status: 'pending_approval' }),
      ]);
      expect((await auditOf(ref.tenantId)).map((event) => event.action)).toEqual(
        expect.arrayContaining(['approval.requested', 'insight.planner_export_submitted']),
      );
    });

    it('records the evidence when a person approves, and the newest approved row wins', async () => {
      const ref = await brand();
      const older = value(
        await service.recordPlannerExport(
          ref,
          plannerInput({
            label: 'Older',
            exportedOn: addDays(today(), -30),
            periodTo: addDays(today(), -31),
          }),
          CHAT,
        ),
      );
      const newer = value(
        await service.recordPlannerExport(
          ref,
          plannerInput({ label: 'Newer', rows: [{ query: 'sound bath', shown: '100 – 1K' }] }),
          CHAT,
        ),
      );
      const approved = value(
        await service.decidePlannerExport(ref, older.id, 'approve', ref.reviewer, 'matches'),
      );
      expect(approved).toMatchObject({
        status: 'approved',
        openApprovalId: null,
        decidedBy: ref.reviewer,
        rows: [{ query: 'sound bath' }, { query: 'ซาวด์บาธ ที่บ้าน' }],
      });
      const [evidence] = value(await service.listEvidence(ref, { limit: 10 }));
      expect(evidence).toMatchObject({
        id: approved.evidenceId,
        sourceType: 'keyword_planner',
        method: 'manual',
        sourceUrl: null,
        metric: { label: 'keywords', value: 2 },
        observedOn: older.exportedOn,
        recordedBy: { type: 'user', id: ref.reviewer },
      });
      expect(evidence?.dataset).toContain('"Older"');
      expect(value(await service.plannerVolumes(ref, ['Sound  BATH', 'unknown']))).toEqual([
        {
          query: 'sound bath',
          shown: '1K – 10K',
          min: 1_000,
          max: 10_000,
          exportId: older.id,
          evidenceId: approved.evidenceId,
          label: 'Older',
          exportedOn: older.exportedOn,
          periodFrom: older.periodFrom,
          periodTo: older.periodTo,
        },
      ]);

      const second = value(
        await service.decidePlannerExport(ref, newer.id, 'approve', ref.reviewer),
      );
      const volumes = value(await service.plannerVolumes(ref, ['sound bath', 'ซาวด์บาธ ที่บ้าน']));
      expect(volumes).toEqual([
        expect.objectContaining({ query: 'sound bath', shown: '100 – 1K', exportId: newer.id }),
        expect.objectContaining({ query: 'ซาวด์บาธ ที่บ้าน', exportId: older.id }),
      ]);
      expect(second.evidenceId).not.toBe(approved.evidenceId);
      const [decided] = await admin<{ status: string; decided_by: string }>(
        'SELECT status, decided_by FROM core.approval_requests WHERE id = $1',
        [older.openApprovalId],
      );
      expect(decided).toMatchObject({ status: 'approved', decided_by: ref.reviewer });
      expect(
        await service.decidePlannerExport(ref, older.id, 'reject', ref.reviewer),
      ).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT', details: { reason: 'invalid_transition' } },
      });
      const audit = await auditOf(ref.tenantId);
      expect(audit.map((event) => event.action)).toEqual(
        expect.arrayContaining([
          'approval.approved',
          'insight.evidence_recorded',
          'insight.planner_export_approved',
        ]),
      );
      const approvedEvent = audit.find(
        (event) => event.action === 'insight.planner_export_approved',
      );
      expect(approvedEvent?.metadata).toMatchObject({ rows: 2, evidenceId: approved.evidenceId });
      expect(JSON.stringify(audit)).not.toContain('1K – 10K');
      expect((await outboxOf(ref.tenantId)).map((row) => row.event_type)).toContain(
        'insight.planner_export_approved',
      );
    });

    it('rejects without evidence or demand, and forgets exports older than a year', async () => {
      const ref = await brand();
      const rejected = value(await service.recordPlannerExport(ref, plannerInput(), CHAT));
      expect(
        value(await service.decidePlannerExport(ref, rejected.id, 'reject', ref.reviewer, 'typo')),
      ).toMatchObject({ status: 'rejected', evidenceId: null, decidedBy: ref.reviewer });
      expect(value(await service.listEvidence(ref, { limit: 10 }))).toEqual([]);
      expect(value(await service.plannerVolumes(ref, ['sound bath']))).toEqual([]);
      expect(value(await service.getPlannerExport(ref, rejected.id)).rows).toHaveLength(2);

      const aging = value(
        await service.recordPlannerExport(
          ref,
          plannerInput({
            exportedOn: addDays(today(), -364),
            periodFrom: addDays(today(), -700),
            periodTo: addDays(today(), -365),
          }),
          CHAT,
        ),
      );
      value(await service.decidePlannerExport(ref, aging.id, 'approve', ref.reviewer));
      expect(value(await service.plannerVolumes(ref, ['sound bath']))).toHaveLength(1);
      clock.advance(2 * DAY);
      expect(value(await service.plannerVolumes(ref, ['sound bath']))).toEqual([]);
    });

    it('refuses an approval whose evidence is no longer fresh, leaving it pending', async () => {
      const ref = await brand();
      const late = value(
        await service.recordPlannerExport(
          ref,
          plannerInput({
            exportedOn: addDays(today(), -365),
            periodFrom: addDays(today(), -700),
            periodTo: addDays(today(), -366),
          }),
          CHAT,
        ),
      );
      clock.advance(DAY);
      expect(
        await service.decidePlannerExport(ref, late.id, 'approve', ref.reviewer),
      ).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED', details: { field: 'observedOn' } },
      });
      expect(value(await service.getPlannerExport(ref, late.id)).status).toBe('pending_approval');
      value(await service.decidePlannerExport(ref, late.id, 'reject', ref.reviewer));
    });

    it('caps pending exports per brand and validates before writing', async () => {
      const ref = await brand();
      for (let index = 0; index < 5; index += 1) {
        value(await service.recordPlannerExport(ref, plannerInput(), CHAT));
      }
      expect(await service.recordPlannerExport(ref, plannerInput(), CHAT)).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT', details: { reason: 'too_many_pending', limit: 5 } },
      });
      const other = await brand();
      expect(
        await service.recordPlannerExport(
          other,
          plannerInput({ rows: [{ query: 'x', shown: 'lots' }] }),
          CHAT,
        ),
      ).toMatchObject({ ok: false, error: { details: { field: 'rows.0.shown' } } });
      expect(value(await service.listPlannerExports(other, { limit: 10 }))).toEqual([]);
      expect(await service.listPlannerExports(other, { limit: 0 })).toMatchObject({ ok: false });
      expect(
        await service.plannerVolumes(
          other,
          Array.from({ length: 2_001 }, (_, index) => `q${String(index)}`),
        ),
      ).toMatchObject({ ok: false, error: { details: { field: 'queries' } } });
      expect(value(await service.plannerVolumes(other, [' ', '']))).toEqual([]);
    });

    it('keeps every tenant’s exports to itself', async () => {
      const ref = await brand();
      const intruder = await brand();
      const submitted = value(await service.recordPlannerExport(ref, plannerInput(), CHAT));
      value(await service.decidePlannerExport(ref, submitted.id, 'approve', ref.reviewer));
      const hijack = { tenantId: intruder.tenantId, brandId: ref.brandId };
      expect(value(await service.listPlannerExports(hijack, { limit: 10 }))).toEqual([]);
      expect(value(await service.plannerVolumes(hijack, ['sound bath']))).toEqual([]);
      expect(await service.getPlannerExport(hijack, submitted.id)).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
      expect(await service.getPlannerExport(ref, 'not-a-uuid')).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
      expect(
        await service.decidePlannerExport(hijack, submitted.id, 'reject', intruder.reviewer),
      ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
      // Another brand of the same tenant sees nothing either.
      const sibling = await brand(ref.tenantId);
      expect(value(await service.plannerVolumes(sibling, ['sound bath']))).toEqual([]);
      expect(
        await service.recordPlannerExport({ ...ref, brandId: ids.next() }, plannerInput(), CHAT),
      ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    });

    it('refuses to map a status the code does not understand', () => {
      const row = {
        id: ids.next(),
        tenant_id: ids.next(),
        brand_id: ids.next(),
        label: 'l',
        locations: 'l',
        language: 'l',
        row_count: '1',
        status: 'archived',
        open_approval_id: null,
        evidence_id: null,
        requested_by_type: 'user',
        requested_by_id: 'u',
        decided_by: null,
        decided_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        exported_on: '2026-12-01',
        period_from: '2026-01-01',
        period_to: '2026-11-30',
      };
      expect(() => toPlannerExport(row)).toThrow(/planner export status/);
    });

    it('constrains the tables beyond the domain', async () => {
      const ref = await brand();
      const insertExport = (status: string, approval: string | null, evidenceId: string | null) =>
        admin(
          `INSERT INTO insight.planner_exports (id, tenant_id, brand_id, label, exported_on, period_from, period_to, locations, language, row_count, status, open_approval_id, evidence_id, requested_by_type, requested_by_id)
           VALUES ($1, $2, $3, 'l', '2026-12-01', '2026-01-01', '2026-11-30', 'TH', 'th', 1, $4, $5, $6, 'system', 't')`,
          [ids.next(), ref.tenantId, ref.brandId, status, approval, evidenceId],
        );
      const submitted = value(await service.recordPlannerExport(ref, plannerInput(), CHAT));
      const submittedApproval = submitted.openApprovalId;
      await expect(insertExport('pending_approval', null, null)).rejects.toThrow(
        /planner_exports_pending_has_approval/,
      );
      await expect(insertExport('approved', null, null)).rejects.toThrow(
        /planner_exports_approved_has_evidence/,
      );
      await expect(
        admin(
          `INSERT INTO insight.planner_exports (id, tenant_id, brand_id, label, exported_on, period_from, period_to, locations, language, row_count, status, open_approval_id, requested_by_type, requested_by_id)
           VALUES ($1, $2, $3, 'l', '2026-12-01', '2026-01-01', '2026-12-02', 'TH', 'th', 1, 'pending_approval', $4, 'system', 't')`,
          [ids.next(), ref.tenantId, ref.brandId, submittedApproval],
        ),
      ).rejects.toThrow(/planner_exports_period_order/);
      await expect(insertExport('rejected', null, null)).rejects.toThrow(
        /planner_exports_decided_by_person/,
      );
      const insertRow = (query: string, min: number, max: number) =>
        admin(
          `INSERT INTO insight.planner_export_rows (tenant_id, export_id, query, shown, volume_min, volume_max)
           VALUES ($1, $2, $3, 'x', $4, $5)`,
          [ref.tenantId, submitted.id, query, min, max],
        );
      await expect(insertRow('Upper', 1, 2)).rejects.toThrow(/planner_export_rows_query_key/);
      await expect(insertRow('lower', 3, 2)).rejects.toThrow(/planner_export_rows_volume_range/);
      await expect(
        admin(`UPDATE insight.planner_export_rows SET shown = 'y' WHERE export_id = $1`, [
          submitted.id,
        ]),
      ).rejects.toThrow();
      await expect(
        admin(
          `INSERT INTO insight.evidence (id, tenant_id, brand_id, source_type, method, source_url, excerpt, observed_on, recorded_by_type, recorded_by_id)
           VALUES ($1, $2, $3, 'keyword_planner', 'chat_web', 'https://ads.google.com/', 'x', '2026-12-01', 'system', 't')`,
          [ids.next(), ref.tenantId, ref.brandId],
        ),
      ).rejects.toThrow(/evidence_source_method_valid/);
    });
  });

  it('constrains the tables beyond the domain: source and method pairs, citations, goals', async () => {
    const ref = await brand();
    const insert = (
      sourceType: string,
      method: string,
      url: string | null,
      dataset: string | null,
    ) =>
      admin(
        `INSERT INTO insight.evidence (id, tenant_id, brand_id, source_type, method, source_url, dataset, excerpt, observed_on, recorded_by_type, recorded_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'x', '2026-12-01', 'system', 't')`,
        [ids.next(), ref.tenantId, ref.brandId, sourceType, method, url, dataset],
      );
    await expect(insert('pantip', 'api', 'https://pantip.com/topic/1', null)).rejects.toThrow(
      /evidence_source_method_valid/,
    );
    await expect(insert('pantip', 'chat_web', null, 'x')).rejects.toThrow(/evidence_cited/);
    await expect(insert('ga4', 'first_party', null, null)).rejects.toThrow(/evidence_cited/);
    await expect(insert('serp', 'chat_web', 'http://x.com', null)).rejects.toThrow(/https/);
    const persona = (audience: string, leadGoal: string) =>
      admin(
        `INSERT INTO insight.personas (id, tenant_id, brand_id, name, audience, description, lead_goal, cta, status, created_by_type, created_by_id)
         VALUES ($1, $2, $3, 'n', $4, 'd', $5, 'c', 'draft', 'system', 't')`,
        [ids.next(), ref.tenantId, ref.brandId, audience, leadGoal],
      );
    // The widened rule (ADR 0049): the union over every playbook, per audience.
    await expect(persona('b2c', 'quote_request')).resolves.toBeDefined();
    await expect(persona('b2b', 'phone_call')).resolves.toBeDefined();
    for (const [audience, goal] of [
      ['b2b', 'booking_request'],
      ['b2b', 'purchase'],
      ['b2b', 'quote_request'],
      ['b2c', 'b2b_quote'],
      ['b2c', 'awareness'],
    ] as const) {
      await expect(persona(audience, goal)).rejects.toThrow(/personas_lead_goal_fits_audience/);
    }
    await expect(
      admin(
        `INSERT INTO insight.personas (id, tenant_id, brand_id, name, audience, description, lead_goal, cta, status, created_by_type, created_by_id)
         VALUES ($1, $2, $3, 'n', 'b2c', 'd', 'line_add', 'c', 'confirmed', 'system', 't')`,
        [ids.next(), ref.tenantId, ref.brandId],
      ),
    ).rejects.toThrow(/personas_confirmed_by_person/);
  });
});
