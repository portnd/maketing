import type {
  BrandId,
  FeedbackService,
  GapDocument,
  GapDocumentId,
  GapTopic,
  GapTopicId,
  Question,
  QuestionId,
} from '@agency-os/feedback';
import { AppError, err, ok, type TenantId, type UserId } from '@agency-os/kernel';
import { describe, expect, it, vi } from 'vitest';
import {
  createFeedbackAdapter,
  createFeedbackBrandSource,
  toGapDocumentDto,
  toGroupDto,
  toQuestionDto,
  toTopicDto,
} from './feedback.js';

const TENANT = '01938f3e-0000-7000-8000-000000000001' as TenantId;
const BRAND = '01938f3e-0000-7000-8000-000000000003' as BrandId;
const TOPIC = '01938f3e-0000-7000-8000-0000000000c1' as GapTopicId;
const DOCUMENT = '01938f3e-0000-7000-8000-0000000000d1' as GapDocumentId;
const QUESTION = '01938f3e-0000-7000-8000-0000000000e1' as QuestionId;
const MEMBER = '01938f3e-0000-7000-8000-0000000000a1' as UserId;
const SCOPE = { tenantId: TENANT, userId: MEMBER };
const AT = new Date('2026-12-02T03:00:00.000Z');
const USER = { type: 'user' as const, id: MEMBER };

const question = (overrides: Partial<Question> = {}): Question => ({
  id: QUESTION,
  tenantId: TENANT,
  brandId: BRAND,
  channel: 'line',
  text: 'มีที่จอดรถไหม',
  context: null,
  redactedItems: 0,
  occurredAt: AT,
  topicId: null,
  recordedBy: USER,
  createdAt: AT,
  ...overrides,
});

const topic = (overrides: Partial<GapTopic> = {}): GapTopic => ({
  id: TOPIC,
  tenantId: TENANT,
  brandId: BRAND,
  name: 'ที่จอดรถ',
  notes: null,
  status: 'open',
  resolvedDocumentId: null,
  resolvedAt: null,
  createdBy: USER,
  createdAt: AT,
  updatedAt: AT,
  ...overrides,
});

const document = (overrides: Partial<GapDocument> = {}): GapDocument => ({
  id: DOCUMENT,
  tenantId: TENANT,
  brandId: BRAND,
  topicId: TOPIC,
  title: 'ที่จอดรถ',
  kind: 'faq',
  body: 'ชั้น B1',
  sourceQuestionIds: [QUESTION],
  status: 'draft',
  review: null,
  decision: null,
  brandDocumentId: null,
  createdBy: USER,
  createdAt: AT,
  updatedAt: AT,
  ...overrides,
});

describe('createFeedbackBrandSource', () => {
  it('answers from Brand Brain: found, not found, or the failure itself', async () => {
    const getBrand = vi
      .fn()
      .mockResolvedValueOnce(ok({ id: BRAND }))
      .mockResolvedValueOnce(err(new AppError('NOT_FOUND', 'no brand')))
      .mockResolvedValueOnce(err(new AppError('DEPENDENCY_UNAVAILABLE', 'db down')));
    const source = createFeedbackBrandSource({ getBrand });
    const ref = { tenantId: TENANT, brandId: BRAND };
    expect(await source.brandExists(ref)).toBe(true);
    expect(await source.brandExists(ref)).toBe(false);
    await expect(source.brandExists(ref)).rejects.toThrow('db down');
  });
});

describe('DTO mapping', () => {
  it('omits what is absent and writes times as ISO strings', () => {
    expect(toQuestionDto(question())).toEqual({
      id: QUESTION,
      channel: 'line',
      text: 'มีที่จอดรถไหม',
      redactedItems: 0,
      occurredAt: AT.toISOString(),
      recordedBy: USER,
    });
    expect(toQuestionDto(question({ context: 'ค้นแล้วไม่เจอ', topicId: TOPIC }))).toMatchObject({
      context: 'ค้นแล้วไม่เจอ',
      topicId: TOPIC,
    });
    expect(toTopicDto(topic(), 3)).toEqual({
      id: TOPIC,
      brandId: BRAND,
      name: 'ที่จอดรถ',
      status: 'open',
      questionCount: 3,
      allowedActions: ['dismiss'],
      createdBy: USER,
      createdAt: AT.toISOString(),
      updatedAt: AT.toISOString(),
    });
    expect(
      toTopicDto(
        topic({ status: 'resolved', notes: 'n', resolvedDocumentId: 'doc-1', resolvedAt: AT }),
        0,
      ),
    ).toMatchObject({
      notes: 'n',
      resolvedDocumentId: 'doc-1',
      resolvedAt: AT.toISOString(),
      allowedActions: [],
    });
  });

  it('maps a reviewed document with its decision and Brand Brain id', () => {
    expect(toGapDocumentDto(document())).toMatchObject({
      status: 'draft',
      allowedActions: ['submit', 'discard'],
    });
    expect(toGapDocumentDto(document()).review).toBeUndefined();
    expect(
      toGapDocumentDto(
        document({
          status: 'approved',
          review: { approvalId: 'a-1', submittedAt: AT, submittedBy: USER },
          decision: { outcome: 'approved', by: MEMBER, at: AT, comment: 'ดี' },
          brandDocumentId: 'doc-1',
        }),
      ),
    ).toMatchObject({
      review: { approvalId: 'a-1', submittedAt: AT.toISOString() },
      decision: { outcome: 'approved', by: MEMBER, at: AT.toISOString(), comment: 'ดี' },
      brandDocumentId: 'doc-1',
      allowedActions: [],
    });
    expect(
      toGapDocumentDto(
        document({ decision: { outcome: 'approved', by: MEMBER, at: AT, comment: null } }),
      ).decision,
    ).toEqual({ outcome: 'approved', by: MEMBER, at: AT.toISOString() });
    expect(
      toGroupDto({
        key: QUESTION,
        label: 'l',
        normalized: 'l',
        count: 1,
        questionIds: [QUESTION],
        examples: ['l'],
        topicIds: [],
        unassigned: 1,
        firstAskedAt: AT,
        lastAskedAt: AT,
      }),
    ).toEqual({
      key: QUESTION,
      label: 'l',
      count: 1,
      questionIds: [QUESTION],
      examples: ['l'],
      topicIds: [],
      unassigned: 1,
      firstAskedAt: AT.toISOString(),
      lastAskedAt: AT.toISOString(),
    });
  });
});

describe('createFeedbackAdapter', () => {
  const summary = { topic: topic(), questionCount: 2 };
  const service = {
    recordQuestion: vi.fn().mockResolvedValue(ok(question())),
    weeklyGroups: vi.fn().mockResolvedValue(
      ok({
        week: { start: '2026-11-30', end: '2026-12-06', from: AT, to: AT },
        total: 0,
        truncated: false,
        groups: [],
        topics: [topic()],
      }),
    ),
    listTopics: vi.fn().mockResolvedValue(ok({ items: [summary], nextBefore: TOPIC })),
    createTopic: vi.fn().mockResolvedValue(ok(summary)),
    getTopic: vi
      .fn()
      .mockResolvedValue(ok({ ...summary, questions: [question()], documents: [document()] })),
    updateTopic: vi.fn().mockResolvedValue(ok(summary)),
    assignQuestions: vi.fn().mockResolvedValue(ok({ ...summary, assigned: 1 })),
    dismissTopic: vi.fn().mockResolvedValue(ok(summary)),
    reopenTopic: vi.fn().mockResolvedValue(ok(summary)),
    listDocuments: vi.fn().mockResolvedValue(ok({ items: [document()] })),
    createDocument: vi.fn().mockResolvedValue(ok(document())),
    getDocument: vi
      .fn()
      .mockResolvedValue(ok({ document: document(), topic: topic(), sources: [question()] })),
    updateDocument: vi.fn().mockResolvedValue(ok(document())),
    submitDocument: vi.fn().mockResolvedValue(ok(document())),
    approveDocument: vi.fn().mockResolvedValue(ok(document())),
    requestChanges: vi.fn().mockResolvedValue(ok(document())),
    discardDocument: vi.fn().mockResolvedValue(ok(document())),
  } satisfies FeedbackService;
  const adapter = createFeedbackAdapter(service);
  const brand = { tenantId: TENANT, brandId: BRAND };
  const actor = { type: 'user', id: MEMBER };

  it('acts as the signed-in user and turns ISO times into instants', async () => {
    await adapter.recordQuestion(SCOPE, BRAND, {
      channel: 'line',
      text: 'q',
      occurredAt: '2026-12-01T10:00:00+07:00',
    });
    await adapter.recordQuestion(SCOPE, BRAND, { channel: 'web', text: 'q' });
    expect(service.recordQuestion.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      {
        ...brand,
        actor,
        input: {
          channel: 'line',
          text: 'q',
          context: undefined,
          occurredAt: new Date('2026-12-01T03:00:00.000Z'),
        },
      },
      {
        ...brand,
        actor,
        input: { channel: 'web', text: 'q', context: undefined, occurredAt: undefined },
      },
    ]);
  });

  it('maps every read and write through to the service', async () => {
    expect(await adapter.weeklyGroups(SCOPE, BRAND, '2026-12-02')).toMatchObject({
      ok: true,
      value: { week: { start: '2026-11-30' }, topics: [{ id: TOPIC, name: 'ที่จอดรถ' }] },
    });
    expect(await adapter.listTopics(SCOPE, BRAND, { limit: 10 })).toMatchObject({
      ok: true,
      value: { items: [{ id: TOPIC, questionCount: 2 }], nextBefore: TOPIC },
    });
    expect(await adapter.listDocuments(SCOPE, BRAND, { limit: 10 })).toEqual({
      ok: true,
      value: { items: [toGapDocumentDto(document())] },
    });
    await adapter.createTopic(SCOPE, BRAND, { name: 'n', questionIds: [QUESTION] });
    expect(await adapter.getTopic(SCOPE, BRAND, TOPIC)).toMatchObject({
      ok: true,
      value: { questions: [{ id: QUESTION }], documents: [{ id: DOCUMENT }] },
    });
    await adapter.updateTopic(SCOPE, BRAND, TOPIC, { notes: null });
    expect(await adapter.assignQuestions(SCOPE, BRAND, TOPIC, [QUESTION])).toMatchObject({
      ok: true,
      value: { assigned: 1 },
    });
    await adapter.moveTopic(SCOPE, BRAND, TOPIC, 'dismiss');
    await adapter.moveTopic(SCOPE, BRAND, TOPIC, 'reopen');
    await adapter.createDocument(SCOPE, BRAND, {
      topicId: TOPIC,
      title: 't',
      kind: 'faq',
      body: 'b',
      sourceQuestionIds: [QUESTION],
    });
    expect(await adapter.getDocument(SCOPE, BRAND, DOCUMENT)).toMatchObject({
      ok: true,
      value: { topic: { id: TOPIC, name: 'ที่จอดรถ', status: 'open' }, sources: [{ id: QUESTION }] },
    });
    await adapter.updateDocument(SCOPE, BRAND, DOCUMENT, { body: 'b2' });
    await adapter.submitDocument(SCOPE, BRAND, DOCUMENT);
    await adapter.discardDocument(SCOPE, BRAND, DOCUMENT);
    await adapter.decideDocument(SCOPE, BRAND, DOCUMENT, { outcome: 'approve' });
    await adapter.decideDocument(SCOPE, BRAND, DOCUMENT, { outcome: 'request_changes' });

    expect(service.createTopic).toHaveBeenCalledWith({
      ...brand,
      actor,
      input: { name: 'n', notes: undefined },
      questionIds: [QUESTION],
    });
    expect(service.updateTopic).toHaveBeenCalledWith({
      ...brand,
      actor,
      topicId: TOPIC,
      input: { notes: null },
    });
    expect(service.dismissTopic).toHaveBeenCalledTimes(1);
    expect(service.reopenTopic).toHaveBeenCalledTimes(1);
    expect(service.createDocument).toHaveBeenCalledWith({
      ...brand,
      actor,
      topicId: TOPIC,
      input: { title: 't', kind: 'faq', body: 'b', sourceQuestionIds: [QUESTION] },
    });
    expect(service.updateDocument).toHaveBeenCalledWith({
      ...brand,
      actor,
      documentId: DOCUMENT,
      input: { title: undefined, kind: undefined, body: 'b2', sourceQuestionIds: undefined },
    });
    expect(service.approveDocument).toHaveBeenCalledWith({
      ...brand,
      documentId: DOCUMENT,
      userId: MEMBER,
      comment: undefined,
    });
    // The module refuses an empty comment; the route requires one before it gets here.
    expect(service.requestChanges).toHaveBeenCalledWith({
      ...brand,
      documentId: DOCUMENT,
      userId: MEMBER,
      comment: '',
    });
  });
});
