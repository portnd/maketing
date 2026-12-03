/**
 * The Feedback Loop against PostgreSQL 17: recording, weekly grouping, topics, the gap document
 * review and its atomic hand-off to Brand Brain, RLS, constraints and audit.
 */
import { createApprovalsService, createKyselyApprovalsUnitOfWork } from '@agency-os/approvals';
import { verifyAuditChain } from '@agency-os/audit';
import { createBrandBrainService, createScopedBrandBrainUnitOfWork } from '@agency-os/brand-brain';
import { createDatabase, withAccessScope, type Database } from '@agency-os/db';
import {
  AppError,
  err,
  map,
  uuidV7Generator,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  createFeedbackService,
  type FeedbackService,
} from '../src/application/feedback-service.js';
import type { BrandSource, KnowledgeBase } from '../src/application/ports.js';
import { GAP_DOCUMENT_REVIEW_KIND, type GapDocument } from '../src/domain/gap-document.js';
import { MAX_GROUPED_QUESTIONS } from '../src/domain/grouping.js';
import type { BrandId, GapTopicId, Question } from '../src/domain/question.js';
import {
  createKyselyFeedbackUnitOfWork,
  toGapDocument,
  toQuestion,
  toTopic,
  type KnowledgeBinding,
} from '../src/infrastructure/kysely-feedback.js';

const { adminUrl, appUrl } = inject('postgres');
const ids = uuidV7Generator;
const NOW = '2026-12-02T03:00:00.000Z';
const CHAT = { type: 'agent' as const, id: 'claude-chat:user-1' };

interface Ref {
  tenantId: TenantId;
  brandId: BrandId;
  reviewer: UserId;
}

async function newBrand(): Promise<Ref> {
  const tenantId = ids.next<'TenantId'>();
  const brandId = ids.next<'BrandId'>();
  const reviewer = ids.next<'UserId'>();
  const suffix = randomBytes(5).toString('hex');
  await withClient(adminUrl, async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
      tenantId,
      `fb-${suffix}`,
    ]);
    await client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'Brand',
    ]);
    await client.query(
      'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)',
      [reviewer, `idp|${suffix}`, `${suffix}@example.com`, 'Reviewer'],
    );
  });
  return { tenantId, brandId, reviewer };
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

const brandDocumentsOf = (tenantId: TenantId) =>
  admin<{ id: string; kind: string; title: string }>(
    'SELECT id, kind, title FROM brand_brain.documents WHERE tenant_id = $1 ORDER BY created_at',
    [tenantId],
  );

const approvalOf = (id: string) =>
  admin<{ kind: string; status: string; subject_id: string; decision_note: string | null }>(
    'SELECT kind, status, subject_id, decision_note FROM core.approval_requests WHERE id = $1',
    [id],
  ).then((rows) => rows[0]);

function value<T>(result: Result<T, Error>): T {
  if (!result.ok) throw result.error;
  return result.value;
}

/** Brand Brain bound to the feedback transaction, as the API's composition root binds it. */
const brandBrainIn: KnowledgeBinding = (trx, scope) => {
  const brandBrain = createBrandBrainService({
    uow: createScopedBrandBrainUnitOfWork(trx, scope, ids),
    // Adding a document never embeds (the worker does, from the outbox).
    embedder: { embed: () => Promise.resolve(err(new AppError('INTERNAL', 'not used'))) },
    ids,
    clock: { now: () => new Date(NOW) },
  });
  return {
    async addDocument(document) {
      const added = await brandBrain.addDocument({
        tenantId: scope.tenantId,
        brandId: document.brandId,
        actor: document.actor,
        document: { kind: document.kind, title: document.title, text: document.text },
      });
      return map(added, (value) => ({ documentId: value.document.id, created: value.created }));
    },
  };
};

describe('feedback (PostgreSQL)', () => {
  let db: Database;
  let service: FeedbackService;
  let failing: FeedbackService;
  const clock = new ManualClock(NOW);
  const known = new Set<string>();
  const brands: BrandSource = {
    brandExists: (ref) => Promise.resolve(known.has(ref.brandId)),
  };

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'feedback-tests',
      maxConnections: 6,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    service = createFeedbackService({
      uow: createKyselyFeedbackUnitOfWork({ db, ids, clock, knowledgeIn: brandBrainIn }),
      brands,
      ids,
      clock,
    });
    const refusing: KnowledgeBase = {
      addDocument: () => Promise.resolve(err(new AppError('VALIDATION_FAILED', 'refused'))),
    };
    failing = createFeedbackService({
      uow: createKyselyFeedbackUnitOfWork({ db, ids, clock, knowledgeIn: () => refusing }),
      brands,
      ids,
      clock,
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  async function brand(): Promise<Ref> {
    const ref = await newBrand();
    known.add(ref.brandId);
    return ref;
  }

  const brandOf = (ref: Ref) => ({ tenantId: ref.tenantId, brandId: ref.brandId });

  async function ask(ref: Ref, text: string, occurredAt?: string): Promise<Question> {
    return value(
      await service.recordQuestion({
        ...brandOf(ref),
        actor: CHAT,
        input: {
          channel: 'line',
          text,
          ...(occurredAt !== undefined && { occurredAt: new Date(occurredAt) }),
        },
      }),
    );
  }

  async function topicWith(ref: Ref, name: string, questions: readonly Question[]) {
    return value(
      await service.createTopic({
        ...brandOf(ref),
        actor: CHAT,
        input: { name },
        questionIds: questions.map((question) => question.id),
      }),
    ).topic;
  }

  async function drafted(ref: Ref, topicId: GapTopicId, sources: readonly Question[]) {
    return value(
      await service.createDocument({
        ...brandOf(ref),
        actor: CHAT,
        topicId,
        input: {
          title: 'ที่จอดรถ',
          kind: 'faq',
          body: '## จอดรถได้ที่ไหน\n\nชั้น B1 ของอาคาร ฟรี 2 ชั่วโมง',
          sourceQuestionIds: sources.map((question) => question.id),
        },
      }),
    );
  }

  const at = (ref: Ref, document: GapDocument) => ({
    ...brandOf(ref),
    documentId: document.id,
    actor: CHAT,
  });

  it('runs the first cycle: questions → weekly group → topic → draft → approval → Brand Brain', async () => {
    const ref = await brand();
    const first = await ask(ref, 'มีที่จอดรถไหมครับ โทร 081-234-5678', '2026-11-30T02:00:00Z');
    const second = await ask(ref, 'มีที่จอดรถมั้ยคะ', '2026-12-01T02:00:00Z');
    await ask(ref, 'ราคาเท่าไหร่', '2026-12-01T03:00:00Z');
    await ask(ref, 'คำถามสัปดาห์ก่อน', '2026-11-29T16:59:59Z');
    expect(first.text).toBe('มีที่จอดรถไหมครับ โทร [redacted-phone]');

    const week = value(await service.weeklyGroups({ ...brandOf(ref), week: '2026-12-02' }));
    expect(week).toMatchObject({
      week: { start: '2026-11-30', end: '2026-12-06' },
      total: 3,
      truncated: false,
      topics: [],
    });
    expect(week.groups.map((group) => [group.count, group.questionIds])).toEqual([
      [2, [first.id, second.id]],
      [1, [expect.any(String)]],
    ]);

    const topic = await topicWith(ref, 'ที่จอดรถ', [first, second]);
    expect(topic.status).toBe('open');
    const regrouped = value(await service.weeklyGroups(brandOf(ref)));
    expect(regrouped.groups[0]).toMatchObject({ topicIds: [topic.id], unassigned: 0 });
    expect(regrouped.topics).toEqual([topic]);

    const draft = await drafted(ref, topic.id, [first, second]);
    expect(value(await service.getTopic({ ...brandOf(ref), topicId: topic.id }))).toMatchObject({
      topic: { status: 'drafting' },
      questionCount: 2,
      questions: [{ id: second.id }, { id: first.id }],
      documents: [{ id: draft.id, status: 'draft' }],
    });

    const submitted = value(await service.submitDocument(at(ref, draft)));
    const approvalId = submitted.review?.approvalId ?? '';
    expect(await approvalOf(approvalId)).toMatchObject({
      kind: GAP_DOCUMENT_REVIEW_KIND,
      status: 'pending',
      subject_id: draft.id,
    });
    // Nothing enters Brand Brain without approval (§8.12 DoD).
    expect(await brandDocumentsOf(ref.tenantId)).toEqual([]);

    clock.advance(60_000);
    const approved = value(
      await service.approveDocument({
        ...brandOf(ref),
        documentId: draft.id,
        userId: ref.reviewer,
        comment: 'ถูกต้อง',
      }),
    );
    const [brandDocument] = await brandDocumentsOf(ref.tenantId);
    expect(brandDocument).toMatchObject({ kind: 'faq', title: 'ที่จอดรถ' });
    expect(approved).toMatchObject({
      status: 'approved',
      brandDocumentId: brandDocument?.id,
      decision: { outcome: 'approved', by: ref.reviewer, comment: 'ถูกต้อง' },
    });
    expect(await approvalOf(approvalId)).toMatchObject({
      status: 'approved',
      decision_note: 'ถูกต้อง',
    });
    const details = value(await service.getDocument({ ...brandOf(ref), documentId: draft.id }));
    expect(details.topic).toMatchObject({
      status: 'resolved',
      resolvedDocumentId: brandDocument?.id,
    });
    expect(details.sources.map((question) => question.id)).toEqual([first.id, second.id]);

    const audit = await auditOf(ref.tenantId);
    expect(audit.map((event) => event.action)).toEqual([
      'feedback.question_recorded',
      'feedback.question_recorded',
      'feedback.question_recorded',
      'feedback.question_recorded',
      'feedback.topic_created',
      'feedback.questions_assigned',
      'feedback.gap_document_drafted',
      'approval.requested',
      'feedback.gap_document_submitted',
      'approval.approved',
      'brand_document.added',
      'feedback.gap_document_approved',
    ]);
    // Ids, statuses and counts reach the audit log; customers' and reviewers' words do not.
    // The whole phone number, not a fragment: ids and timestamps in the rows are random.
    for (const words of ['จอดรถ', 'ถูกต้อง', '081-234-5678', '0812345678', '[redacted']) {
      expect(JSON.stringify(audit.filter((e) => e.action.startsWith('feedback.')))).not.toContain(
        words,
      );
    }
    expect(audit.at(-1)?.metadata).toEqual({
      gapDocumentId: draft.id,
      topicId: topic.id,
      brandId: ref.brandId,
      from: 'in_review',
      to: 'approved',
      topicFrom: 'in_review',
      topicTo: 'resolved',
      approvalId,
      brandDocumentId: brandDocument?.id,
    });
    const outbox = await outboxOf(ref.tenantId);
    expect(outbox.map((event) => event.event_type)).toEqual([
      'feedback.question_recorded',
      'feedback.question_recorded',
      'feedback.question_recorded',
      'feedback.question_recorded',
      'approval.requested',
      'feedback.gap_document_submitted',
      'approval.decided',
      'brand_document.added',
      'feedback.gap_document_approved',
    ]);
    expect(outbox.at(-1)?.payload).toEqual({
      gapDocumentId: draft.id,
      topicId: topic.id,
      brandId: ref.brandId,
      approvalId,
      brandDocumentId: brandDocument?.id,
    });
    const chain = await withAccessScope(db, { tenantId: ref.tenantId }, (trx) =>
      verifyAuditChain(trx, ref.tenantId),
    );
    expect(chain).toMatchObject({ ok: true });
  });

  it('sends a draft back, takes the edit and the new citations, and resubmits', async () => {
    const ref = await brand();
    const a = await ask(ref, 'คนท้องทำได้ไหม');
    const b = await ask(ref, 'ตั้งครรภ์ทำ sound bath ได้ไหม');
    const topic = await topicWith(ref, 'การตั้งครรภ์', [a]);
    const draft = await drafted(ref, topic.id, [a]);
    const first = value(await service.submitDocument(at(ref, draft))).review?.approvalId ?? '';
    const back = value(
      await service.requestChanges({
        ...brandOf(ref),
        documentId: draft.id,
        userId: ref.reviewer,
        comment: 'ต้องให้ปรึกษาแพทย์ก่อน',
      }),
    );
    expect(back).toMatchObject({
      status: 'changes_requested',
      decision: { outcome: 'changes_requested', comment: 'ต้องให้ปรึกษาแพทย์ก่อน' },
    });
    expect(await approvalOf(first)).toMatchObject({ status: 'rejected' });
    expect(value(await service.getTopic({ ...brandOf(ref), topicId: topic.id })).topic.status).toBe(
      'drafting',
    );

    // b is not in the topic yet: citing it is refused until it is assigned.
    expect(
      await service.updateDocument({
        ...at(ref, draft),
        input: { sourceQuestionIds: [a.id, b.id] },
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { reason: 'not_in_topic' } },
    });
    value(
      await service.assignQuestions({
        ...brandOf(ref),
        topicId: topic.id,
        actor: CHAT,
        questionIds: [b.id],
      }),
    );
    const edited = value(
      await service.updateDocument({
        ...at(ref, draft),
        input: { body: 'ปรึกษาแพทย์ก่อนเข้าร่วม', sourceQuestionIds: [a.id, b.id] },
      }),
    );
    expect(edited.sourceQuestionIds).toEqual([a.id, b.id].sort());
    expect(
      value(await service.getDocument({ ...brandOf(ref), documentId: draft.id })).sources,
    ).toHaveLength(2);
    expect(value(await service.updateDocument({ ...at(ref, draft), input: {} }))).toEqual(edited);

    const again = value(await service.submitDocument(at(ref, draft)));
    expect(again.review?.approvalId).not.toBe(first);
    expect(again.decision).toBeNull();
    const audit = await auditOf(ref.tenantId);
    expect(
      audit.find((event) => event.action === 'feedback.gap_document_updated')?.metadata,
    ).toEqual({
      gapDocumentId: draft.id,
      topicId: topic.id,
      brandId: ref.brandId,
      fields: ['body', 'sourceQuestionIds'],
    });
  });

  it('rolls everything back when Brand Brain refuses the document: nothing is half-approved', async () => {
    const ref = await brand();
    const question = await ask(ref, 'รับบัตรเครดิตไหม');
    const topic = await topicWith(ref, 'การชำระเงิน', [question]);
    const draft = await drafted(ref, topic.id, [question]);
    const approvalId = value(await service.submitDocument(at(ref, draft))).review?.approvalId ?? '';
    const before = (await auditOf(ref.tenantId)).length;

    const refused = await failing.approveDocument({
      ...brandOf(ref),
      documentId: draft.id,
      userId: ref.reviewer,
    });
    expect(refused).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(await approvalOf(approvalId)).toMatchObject({ status: 'pending' });
    const details = value(await service.getDocument({ ...brandOf(ref), documentId: draft.id }));
    expect([details.document.status, details.topic.status]).toEqual(['in_review', 'in_review']);
    expect(await brandDocumentsOf(ref.tenantId)).toEqual([]);
    expect(await auditOf(ref.tenantId)).toHaveLength(before);
  });

  it('refuses steps the lifecycles do not allow, and writes nothing for them', async () => {
    const ref = await brand();
    const question = await ask(ref, 'เปิดกี่โมง');
    const topic = await topicWith(ref, 'เวลาเปิด', [question]);
    const draft = await drafted(ref, topic.id, [question]);
    const audited = (await auditOf(ref.tenantId)).length;

    // One draft per topic at a time.
    expect(await drafted(ref, topic.id, [question]).catch((error: unknown) => error)).toMatchObject(
      { code: 'CONFLICT', details: { status: 'drafting', event: 'draft_started' } },
    );
    expect(
      await service.approveDocument({
        ...brandOf(ref),
        documentId: draft.id,
        userId: ref.reviewer,
      }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(
      await service.requestChanges({
        ...brandOf(ref),
        documentId: draft.id,
        userId: ref.reviewer,
        comment: 'x',
      }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(
      await service.approveDocument({
        ...brandOf(ref),
        documentId: draft.id,
        userId: ref.reviewer,
        comment: 'ก'.repeat(2_001),
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(
      await service.requestChanges({
        ...brandOf(ref),
        documentId: draft.id,
        userId: ref.reviewer,
        comment: ' ',
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(
      await service.dismissTopic({ ...brandOf(ref), topicId: topic.id, actor: CHAT }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect((await auditOf(ref.tenantId)).length).toBe(audited);

    // Moving the cited question to another topic blocks the submission.
    const other = await topicWith(ref, 'อื่น ๆ', [question]);
    expect(await service.submitDocument(at(ref, draft))).toMatchObject({
      ok: false,
      error: { details: { reason: 'not_in_topic' } },
    });
    // A discarded draft returns its topic to open, and it is final.
    const discarded = value(await service.discardDocument(at(ref, draft)));
    expect(discarded.status).toBe('discarded');
    expect(value(await service.getTopic({ ...brandOf(ref), topicId: topic.id })).topic.status).toBe(
      'open',
    );
    expect(await service.updateDocument({ ...at(ref, draft), input: { body: 'x' } })).toMatchObject(
      {
        ok: false,
        error: { code: 'CONFLICT' },
      },
    );
    expect(await service.discardDocument(at(ref, draft))).toMatchObject({ ok: false });

    // A dismissed topic takes no questions until it is reopened.
    value(await service.dismissTopic({ ...brandOf(ref), topicId: other.id, actor: CHAT }));
    expect(
      await service.assignQuestions({
        ...brandOf(ref),
        topicId: other.id,
        actor: CHAT,
        questionIds: [question.id],
      }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT', details: { status: 'dismissed' } } });
    const reopened = value(
      await service.reopenTopic({ ...brandOf(ref), topicId: other.id, actor: CHAT }),
    );
    expect(reopened).toMatchObject({ topic: { status: 'open' }, questionCount: 1 });
  });

  it('names topics uniquely per brand ignoring case, renames them and merges groups', async () => {
    const ref = await brand();
    const [a, b] = [await ask(ref, 'จองยังไง'), await ask(ref, 'จองผ่าน LINE ได้ไหม')];
    const booking = await topicWith(ref, 'Booking', [a]);
    const other = await topicWith(ref, 'LINE', [b]);
    expect(
      await service.createTopic({ ...brandOf(ref), actor: CHAT, input: { name: 'booking' } }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT', details: { reason: 'name_taken' } } });
    expect(
      await service.updateTopic({
        ...brandOf(ref),
        topicId: other.id,
        actor: CHAT,
        input: { name: 'BOOKING' },
      }),
    ).toMatchObject({ ok: false, error: { details: { reason: 'name_taken' } } });

    const merged = value(
      await service.assignQuestions({
        ...brandOf(ref),
        topicId: booking.id,
        actor: CHAT,
        questionIds: [b.id, b.id, a.id],
      }),
    );
    expect(merged).toMatchObject({ assigned: 2, questionCount: 2 });
    expect((await auditOf(ref.tenantId)).at(-1)?.metadata).toMatchObject({
      questions: 2,
      movedFromOtherTopics: 1,
    });

    const renamed = value(
      await service.updateTopic({
        ...brandOf(ref),
        topicId: booking.id,
        actor: CHAT,
        input: { name: 'booking', notes: 'จองผ่านช่องทางไหนได้บ้าง' },
      }),
    );
    expect(renamed).toMatchObject({ topic: { name: 'booking' }, questionCount: 2 });
    const unchanged = value(
      await service.updateTopic({
        ...brandOf(ref),
        topicId: booking.id,
        actor: CHAT,
        input: { name: 'booking' },
      }),
    );
    expect(unchanged.topic).toEqual(renamed.topic);
    expect(
      await service.assignQuestions({
        ...brandOf(ref),
        topicId: booking.id,
        actor: CHAT,
        questionIds: [ids.next()],
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(
      await service.assignQuestions({
        ...brandOf(ref),
        topicId: booking.id,
        actor: CHAT,
        questionIds: [],
      }),
    ).toMatchObject({ ok: false, error: { details: { field: 'questionIds' } } });

    const listed = value(await service.listTopics({ ...brandOf(ref), limit: 1 }));
    expect(listed.items.map((item) => [item.topic.id, item.questionCount])).toEqual([
      [other.id, 0],
    ]);
    expect(listed.nextBefore).toBe(other.id);
    const rest = value(
      await service.listTopics({ ...brandOf(ref), limit: 10, before: listed.nextBefore }),
    );
    expect(rest.items.map((item) => item.topic.id)).toEqual([booking.id]);
    expect(
      value(await service.listTopics({ ...brandOf(ref), limit: 10, status: 'dismissed' })).items,
    ).toEqual([]);
  });

  it('lists drafts by status, newest first, page by page', async () => {
    const ref = await brand();
    const [a, b] = [await ask(ref, 'q1'), await ask(ref, 'q2')];
    const first = await drafted(ref, (await topicWith(ref, 'T1', [a])).id, [a]);
    const second = await drafted(ref, (await topicWith(ref, 'T2', [b])).id, [b]);
    value(await service.submitDocument(at(ref, first)));
    const page = value(await service.listDocuments({ ...brandOf(ref), limit: 1 }));
    expect(page.items.map((document) => document.id)).toEqual([second.id]);
    expect(page.items[0]?.sourceQuestionIds).toEqual([b.id]);
    const rest = value(
      await service.listDocuments({ ...brandOf(ref), limit: 5, before: page.nextBefore }),
    );
    expect(rest).toEqual({ items: [expect.objectContaining({ id: first.id })] });
    const inReview = value(
      await service.listDocuments({ ...brandOf(ref), limit: 5, status: 'in_review' }),
    );
    expect(inReview.items.map((document) => document.id)).toEqual([first.id]);
  });

  it('groups at most a capped number of questions per week and says when it truncated', async () => {
    const ref = await brand();
    await withClient(adminUrl, async (client) => {
      await client.query(
        `INSERT INTO feedback.questions (id, tenant_id, brand_id, channel, text, occurred_at, recorded_by_type, recorded_by_id)
         SELECT gen_random_uuid(), $1, $2, 'web', 'คำถามที่ ' || n, '2026-12-01T03:00:00Z'::timestamptz + n * interval '1 second', 'system', 'seed'
           FROM generate_series(1, $3::int) AS n`,
        [ref.tenantId, ref.brandId, MAX_GROUPED_QUESTIONS + 1],
      );
    });
    const week = value(await service.weeklyGroups({ ...brandOf(ref), week: '2026-12-01' }));
    expect([week.total, week.truncated]).toEqual([MAX_GROUPED_QUESTIONS, true]);
  });

  it('refuses invalid input and unknown brands, topics and drafts', async () => {
    const ref = await brand();
    const missingBrand = { tenantId: ref.tenantId, brandId: ids.next<'BrandId'>() };
    for (const result of [
      await service.recordQuestion({
        ...missingBrand,
        actor: CHAT,
        input: { channel: 'line', text: 'q' },
      }),
      await service.weeklyGroups(missingBrand),
      await service.listTopics({ ...missingBrand, limit: 10 }),
      await service.listDocuments({ ...missingBrand, limit: 10 }),
      await service.createTopic({ ...missingBrand, actor: CHAT, input: { name: 'x' } }),
    ]) {
      expect(result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    }
    const missingTopic = { ...brandOf(ref), topicId: ids.next<'GapTopicId'>(), actor: CHAT };
    const missingDraft = { ...brandOf(ref), documentId: ids.next<'GapDocumentId'>(), actor: CHAT };
    for (const result of [
      await service.getTopic(missingTopic),
      await service.updateTopic({ ...missingTopic, input: { name: 'x' } }),
      await service.assignQuestions({ ...missingTopic, questionIds: [ids.next()] }),
      await service.dismissTopic(missingTopic),
      await service.createDocument({
        ...brandOf(ref),
        actor: CHAT,
        topicId: missingTopic.topicId,
        input: { title: 't', kind: 'faq', body: 'b', sourceQuestionIds: [ids.next()] },
      }),
      await service.getDocument(missingDraft),
      await service.updateDocument({ ...missingDraft, input: { body: 'x' } }),
      await service.submitDocument(missingDraft),
      await service.discardDocument(missingDraft),
      await service.approveDocument({ ...missingDraft, userId: ref.reviewer }),
      await service.requestChanges({ ...missingDraft, userId: ref.reviewer, comment: 'x' }),
    ]) {
      expect(result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    }
    for (const result of [
      await service.recordQuestion({
        ...brandOf(ref),
        actor: CHAT,
        input: { channel: 'fax', text: 'q' },
      }),
      await service.weeklyGroups({ ...brandOf(ref), week: '2026-13-01' }),
      await service.listTopics({ ...brandOf(ref), limit: 0 }),
      await service.listDocuments({ ...brandOf(ref), limit: 101 }),
      await service.createTopic({ ...brandOf(ref), actor: CHAT, input: { name: ' ' } }),
      await service.createDocument({
        ...brandOf(ref),
        actor: CHAT,
        topicId: missingTopic.topicId,
        input: { title: 't', kind: 'testimonial', body: 'b', sourceQuestionIds: ['q'] },
      }),
    ]) {
      expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    }
    const topic = await topicWith(ref, 'T', []);
    expect(
      await service.updateTopic({
        ...brandOf(ref),
        topicId: topic.id,
        actor: CHAT,
        input: { name: '' },
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(
      await service.updateDocument({ ...missingDraft, input: { kind: 'testimonial' } }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it("keeps every tenant's questions, topics and drafts to itself (RLS)", async () => {
    const mine = await brand();
    const theirs = await brand();
    const question = await ask(mine, 'มีที่จอดรถไหม');
    const topic = await topicWith(mine, 'ที่จอดรถ', [question]);
    const draft = await drafted(mine, topic.id, [question]);
    const foreign = { tenantId: theirs.tenantId, brandId: mine.brandId };
    expect(
      value(await service.weeklyGroups({ ...brandOf(theirs), week: '2026-12-02' })).total,
    ).toBe(0);
    expect(await service.getTopic({ ...foreign, topicId: topic.id })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await service.getDocument({ ...foreign, documentId: draft.id })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    const theirTopic = await topicWith(theirs, 'Theirs', []);
    expect(
      await service.assignQuestions({
        ...brandOf(theirs),
        topicId: theirTopic.id,
        actor: CHAT,
        questionIds: [question.id],
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    const visible = await withAccessScope(db, { tenantId: theirs.tenantId }, (trx) =>
      trx.selectFrom('feedback.questions').select('id').where('id', '=', question.id).execute(),
    );
    expect(visible).toEqual([]);
  });

  it('covers the remaining refusals: unknown or outside questions, submitted drafts, free renames', async () => {
    const ref = await brand();
    const [inside, outside] = [await ask(ref, 'จองยังไง'), await ask(ref, 'มีส่วนลดไหม')];
    expect(
      await service.createTopic({
        ...brandOf(ref),
        actor: CHAT,
        input: { name: 'Booking' },
        questionIds: [ids.next()],
      }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    // The refusal rolled the topic back too: the name is still free.
    const topic = await topicWith(ref, 'Booking', [inside]);
    expect(
      await service.createDocument({
        ...brandOf(ref),
        actor: CHAT,
        topicId: topic.id,
        input: { title: 't', kind: 'faq', body: 'b', sourceQuestionIds: [outside.id] },
      }),
    ).toMatchObject({ ok: false, error: { details: { reason: 'not_in_topic' } } });

    const renamed = value(
      await service.updateTopic({
        ...brandOf(ref),
        topicId: topic.id,
        actor: CHAT,
        input: { name: 'การจอง' },
      }),
    );
    expect(renamed.topic.name).toBe('การจอง');

    const draft = await drafted(ref, topic.id, [inside]);
    const retitled = value(
      await service.updateDocument({ ...at(ref, draft), input: { title: 'วิธีจอง' } }),
    );
    expect(retitled).toMatchObject({ title: 'วิธีจอง', sourceQuestionIds: [inside.id] });
    value(await service.submitDocument(at(ref, draft)));
    expect(await service.submitDocument(at(ref, draft))).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { status: 'in_review', action: 'submit' } },
    });
    const approved = value(
      await service.approveDocument({
        ...brandOf(ref),
        documentId: draft.id,
        userId: ref.reviewer,
      }),
    );
    expect(approved.decision).toMatchObject({ outcome: 'approved', comment: null });
    const none = await createKyselyFeedbackUnitOfWork({
      db,
      ids,
      clock,
      knowledgeIn: brandBrainIn,
    }).run({ tenantId: ref.tenantId }, (tx) => tx.questions.findMany(ref.brandId, []));
    expect(none).toEqual([]);
  });

  describe('database constraints', () => {
    let ref: Ref;
    let topicId: string;
    let questionId: string;

    beforeAll(async () => {
      ref = await brand();
      const question = await ask(ref, 'q');
      questionId = question.id;
      topicId = (await topicWith(ref, 'Constraint topic', [question])).id;
    });

    const insertDocument = (overrides: Record<string, unknown>) => {
      const row = {
        id: ids.next(),
        tenant_id: ref.tenantId,
        brand_id: ref.brandId,
        topic_id: topicId,
        title: 'T',
        kind: 'faq',
        body: 'B',
        status: 'draft',
        brand_document_id: null,
        ...overrides,
      };
      return admin(
        `INSERT INTO feedback.gap_documents (id, tenant_id, brand_id, topic_id, title, kind, body, status, brand_document_id, created_by_type, created_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'system', 'seed')`,
        [
          row.id,
          row.tenant_id,
          row.brand_id,
          row.topic_id,
          row.title,
          row.kind,
          row.body,
          row.status,
          row.brand_document_id,
        ],
      );
    };

    it.each([
      [
        'an approved draft without a person or a brand document',
        { status: 'approved' },
        /approved_by_a_person/,
      ],
      ['a testimonial', { kind: 'testimonial' }, /kind_valid/],
      ['an empty body', { body: '' }, /body_length/],
      ['a draft in review without an approval', { status: 'in_review' }, /review_open/],
      [
        'a draft for a topic of another brand',
        { brand_id: ids.next(), status: 'discarded' },
        /violates foreign key/,
      ],
    ])('rejects %s', async (_name, overrides, error) => {
      await expect(insertDocument(overrides)).rejects.toThrow(error);
    });

    it('allows one live draft per topic', async () => {
      await insertDocument({});
      await expect(insertDocument({})).rejects.toThrow(/one_live_per_topic/);
      await insertDocument({ status: 'discarded' });
    });

    it.each([
      [
        'a resolved topic without its document',
        `UPDATE feedback.gap_topics SET status = 'resolved' WHERE id = $1`,
        /resolution_complete/,
      ],
      [
        'an untrimmed name',
        `UPDATE feedback.gap_topics SET name = ' x' WHERE id = $1`,
        /name_trimmed/,
      ],
      [
        'an unknown status',
        `UPDATE feedback.gap_topics SET status = 'closed' WHERE id = $1`,
        /status_valid/,
      ],
    ])('rejects %s', async (_name, statement, error) => {
      await expect(admin(statement, [topicId])).rejects.toThrow(error);
    });

    it.each([
      [
        'an unknown channel',
        `UPDATE feedback.questions SET channel = 'fax' WHERE id = $1`,
        /channel_valid/,
      ],
      [
        'an over-long text',
        `UPDATE feedback.questions SET text = repeat('a', 1001) WHERE id = $1`,
        /text_length/,
      ],
      [
        'a topic of another brand',
        `UPDATE feedback.questions SET topic_id = gen_random_uuid() WHERE id = $1`,
        /violates foreign key/,
      ],
    ])('rejects a question with %s', async (_name, statement, error) => {
      await expect(admin(statement, [questionId])).rejects.toThrow(error);
    });
  });

  describe('row mapping', () => {
    it('refuses values the CHECKs should have kept out', () => {
      const base = {
        id: 'q',
        tenant_id: 't',
        brand_id: 'b',
        channel: 'line',
        text: 'x',
        context: null,
        redacted_items: '0',
        occurred_at: new Date(NOW),
        topic_id: null,
        recorded_by_type: 'user',
        recorded_by_id: 'u',
        created_at: new Date(NOW),
      };
      expect(toQuestion(base).redactedItems).toBe(0);
      expect(() => toQuestion({ ...base, channel: 'fax' })).toThrow('Unexpected channel');
      expect(() => toQuestion({ ...base, recorded_by_type: 'robot' })).toThrow(
        'Unexpected actor type',
      );
      expect(() =>
        toTopic({
          id: 't',
          tenant_id: 't',
          brand_id: 'b',
          name: 'n',
          notes: null,
          status: 'closed',
          resolved_document_id: null,
          resolved_at: null,
          created_by_type: 'user',
          created_by_id: 'u',
          created_at: new Date(NOW),
          updated_at: new Date(NOW),
        }),
      ).toThrow('Unexpected topic status');
      const document = {
        id: 'd',
        tenant_id: 't',
        brand_id: 'b',
        topic_id: 't',
        title: 'T',
        kind: 'faq',
        body: 'B',
        status: 'draft',
        review_approval_id: null,
        submitted_at: null,
        submitted_by_type: null,
        submitted_by_id: null,
        decision: null,
        decided_by: null,
        decided_at: null,
        decision_comment: null,
        brand_document_id: null,
        created_by_type: 'user',
        created_by_id: 'u',
        created_at: new Date(NOW),
        updated_at: new Date(NOW),
      };
      expect(toGapDocument(document, ['b', 'a'])).toMatchObject({
        sourceQuestionIds: ['a', 'b'],
        review: null,
        decision: null,
      });
      expect(() => toGapDocument({ ...document, kind: 'testimonial' }, [])).toThrow(
        'Unexpected document kind',
      );
      expect(() =>
        toGapDocument(
          { ...document, decision: 'maybe', decided_by: 'u', decided_at: new Date(NOW) },
          [],
        ),
      ).toThrow('Unexpected decision');
    });
  });

  it('is decided only through the module: the generic approvals service refuses the kind', async () => {
    const ref = await brand();
    const question = await ask(ref, 'q');
    const topic = await topicWith(ref, 'Generic', [question]);
    const draft = await drafted(ref, topic.id, [question]);
    const approvalId = value(await service.submitDocument(at(ref, draft))).review?.approvalId ?? '';
    const generic = createApprovalsService({
      uow: createKyselyApprovalsUnitOfWork(db, ids),
      ids,
      clock,
      moduleDecidedKinds: [GAP_DOCUMENT_REVIEW_KIND],
    });
    expect(
      await generic.decide({
        tenantId: ref.tenantId,
        approvalId: approvalId as Parameters<typeof generic.decide>[0]['approvalId'],
        decision: 'approve',
        decidedBy: ref.reviewer,
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'decided_in_module' } },
    });
    expect(await brandDocumentsOf(ref.tenantId)).toEqual([]);
  });
});
