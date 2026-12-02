import { AppError, err } from '@agency-os/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ROLES, roleGrants, type Permission, type Role } from '../src/auth/permissions.js';
import { ALICE, createTestApi, TENANT_A, TENANT_B, type TestApi } from './fakes.js';
import {
  FEEDBACK_BRAND,
  GAP_DOCUMENT_1,
  QUESTION_1,
  QUESTION_2,
  TOPIC_1,
  topicDto,
} from './feedback-fakes.js';

const BASE = `/v1/tenants/${TENANT_A}/brands/${FEEDBACK_BRAND}/feedback`;
const TOPIC = `${BASE}/topics/${TOPIC_1}`;
const DOCUMENT = `${BASE}/documents/${GAP_DOCUMENT_1}`;
const SCOPE = { tenantId: TENANT_A, userId: ALICE };

interface RouteCase {
  readonly name: string;
  readonly method: 'GET' | 'POST' | 'PATCH';
  readonly url: string;
  readonly permission: Permission;
  readonly payload?: Record<string, unknown>;
  readonly status?: number;
}

const DRAFT = {
  topicId: TOPIC_1,
  title: 'ที่จอดรถ',
  kind: 'faq',
  body: '## จอดรถได้ที่ไหน\n\nชั้น B1',
  sourceQuestionIds: [QUESTION_1, QUESTION_2],
};

/** Every feedback route with a valid request and the permission it must require. */
const ROUTES: readonly RouteCase[] = [
  {
    name: 'record question',
    method: 'POST',
    url: `${BASE}/questions`,
    permission: 'feedback.write',
    payload: { channel: 'claude_chat', text: 'มีที่จอดรถไหมคะ' },
    status: 201,
  },
  {
    name: 'weekly groups',
    method: 'GET',
    url: `${BASE}/questions/weekly`,
    permission: 'feedback.read',
  },
  { name: 'list topics', method: 'GET', url: `${BASE}/topics`, permission: 'feedback.read' },
  {
    name: 'create topic',
    method: 'POST',
    url: `${BASE}/topics`,
    permission: 'feedback.write',
    payload: { name: 'ที่จอดรถ', questionIds: [QUESTION_1] },
    status: 201,
  },
  { name: 'get topic', method: 'GET', url: TOPIC, permission: 'feedback.read' },
  {
    name: 'update topic',
    method: 'PATCH',
    url: TOPIC,
    permission: 'feedback.write',
    payload: { name: 'การจอดรถ' },
  },
  {
    name: 'assign questions',
    method: 'POST',
    url: `${TOPIC}/questions`,
    permission: 'feedback.write',
    payload: { questionIds: [QUESTION_1, QUESTION_2] },
  },
  { name: 'dismiss topic', method: 'POST', url: `${TOPIC}/dismiss`, permission: 'feedback.write' },
  { name: 'reopen topic', method: 'POST', url: `${TOPIC}/reopen`, permission: 'feedback.write' },
  {
    name: 'list documents',
    method: 'GET',
    url: `${BASE}/documents`,
    permission: 'feedback.read',
  },
  {
    name: 'create document',
    method: 'POST',
    url: `${BASE}/documents`,
    permission: 'feedback.write',
    payload: DRAFT,
    status: 201,
  },
  { name: 'get document', method: 'GET', url: DOCUMENT, permission: 'feedback.read' },
  {
    name: 'update document',
    method: 'PATCH',
    url: DOCUMENT,
    permission: 'feedback.write',
    payload: { body: 'ใหม่' },
  },
  {
    name: 'submit document',
    method: 'POST',
    url: `${DOCUMENT}/submit`,
    permission: 'feedback.write',
  },
  {
    name: 'discard document',
    method: 'POST',
    url: `${DOCUMENT}/discard`,
    permission: 'feedback.write',
  },
  {
    name: 'approve document',
    method: 'POST',
    url: `${DOCUMENT}/approve`,
    permission: 'feedback.approve',
    payload: {},
  },
  {
    name: 'request changes',
    method: 'POST',
    url: `${DOCUMENT}/request-changes`,
    permission: 'feedback.approve',
    payload: { comment: 'ใส่ค่าจอดรถด้วย' },
  },
];

describe('feedback routes', () => {
  let api: TestApi;
  let token: string;

  beforeAll(async () => {
    api = await createTestApi();
    token = await api.tokenFor('idp|alice');
  });

  afterAll(async () => {
    await api.app.close();
  });

  beforeEach(() => {
    api.feedbackPort.calls.length = 0;
    api.feedbackPort.next = undefined;
    api.world.roles.set(`${ALICE}:${TENANT_A}`, 'agency_owner');
  });

  const send = (route: Pick<RouteCase, 'method' | 'url' | 'payload'>, auth = true) =>
    api.app.inject({
      method: route.method,
      url: route.url,
      ...(auth && { headers: { authorization: `Bearer ${token}` } }),
      ...(route.payload !== undefined && { payload: route.payload }),
    });

  const asRole = (role: Role) => {
    api.world.roles.set(`${ALICE}:${TENANT_A}`, role);
  };

  describe('authorization matrix (every role × every route)', () => {
    const cases = ROUTES.flatMap((route) =>
      ROLES.map((role) => ({ route, role, allowed: roleGrants(role, route.permission) })),
    );
    const allowed = cases
      .filter((c) => c.allowed)
      .map((c) => [c.route.name, c.role, c.route] as const);
    const denied = cases
      .filter((c) => !c.allowed)
      .map((c) => [c.route.name, c.role, c.route] as const);

    it('exercises both outcomes', () => {
      expect(allowed.length).toBeGreaterThan(0);
      expect(denied.length).toBeGreaterThan(0);
    });

    it.each(allowed)('%s as %s is allowed', async (_name, role, route) => {
      asRole(role);
      const response = await send(route);
      expect(response.statusCode).toBe(route.status ?? 200);
      expect(api.feedbackPort.calls).toHaveLength(1);
    });

    it.each(denied)(
      '%s as %s is forbidden before the module is called',
      async (_name, role, route) => {
        asRole(role);
        const response = await send(route);
        expect(response.statusCode).toBe(403);
        expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
        expect(api.feedbackPort.calls).toHaveLength(0);
      },
    );

    it('lets the Creative Director side and the client let documents into Brand Brain', () => {
      expect(ROLES.filter((role) => roleGrants(role, 'feedback.approve'))).toEqual([
        'agency_owner',
        'creative',
        'client_admin',
        'client_approver',
      ]);
      expect(ROLES.filter((role) => roleGrants(role, 'feedback.write'))).toEqual([
        'agency_owner',
        'strategist',
        'creative',
        'ops',
        'client_admin',
      ]);
      expect(ROLES.every((role) => roleGrants(role, 'feedback.read'))).toBe(true);
    });
  });

  it.each(ROUTES)('$name: anonymous callers get 401 and reach nothing', async (route) => {
    const response = await send(route, false);
    expect(response.statusCode).toBe(401);
    expect(api.feedbackPort.calls).toHaveLength(0);
  });

  it.each(ROUTES)(
    '$name: a non-member gets 404 for the tenant and reaches nothing',
    async (route) => {
      const response = await send({ ...route, url: route.url.replaceAll(TENANT_A, TENANT_B) });
      expect(response.statusCode).toBe(404);
      expect(api.feedbackPort.calls).toHaveLength(0);
    },
  );

  it('records a question with the validated body and returns it de-identified', async () => {
    const response = await send({
      method: 'POST',
      url: `${BASE}/questions`,
      payload: {
        channel: 'line',
        text: 'มีที่จอดรถไหมคะ โทร 081-234-5678',
        context: 'ค้นหา "ที่จอดรถ" แล้วไม่เจอ',
        occurredAt: '2026-12-01T10:00:00+07:00',
      },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ text: 'มีที่จอดรถไหมคะ โทร [redacted-phone]' });
    expect(api.feedbackPort.calls[0]?.args).toEqual([
      SCOPE,
      FEEDBACK_BRAND,
      {
        channel: 'line',
        text: 'มีที่จอดรถไหมคะ โทร 081-234-5678',
        context: 'ค้นหา "ที่จอดรถ" แล้วไม่เจอ',
        occurredAt: '2026-12-01T10:00:00+07:00',
      },
    ]);
  });

  it.each([
    ['an unknown channel', { channel: 'email', text: 'q' }],
    ['an empty text', { channel: 'line', text: '' }],
    ['a text far over the limit', { channel: 'line', text: 'a'.repeat(2_001) }],
    ['a time without an offset', { channel: 'line', text: 'q', occurredAt: '2026-12-01T10:00' }],
    ['an unknown field', { channel: 'line', text: 'q', customerName: 'สมชาย' }],
  ])('refuses to record %s before the module is called', async (_name, payload) => {
    const response = await send({ method: 'POST', url: `${BASE}/questions`, payload });
    expect(response.statusCode).toBe(400);
    expect(api.feedbackPort.calls).toHaveLength(0);
  });

  it('serves the weekly groups for a week, or this week by default', async () => {
    const week = await send({ method: 'GET', url: `${BASE}/questions/weekly?week=2026-12-02` });
    expect(week.json()).toMatchObject({
      week: { start: '2026-11-30', end: '2026-12-06' },
      groups: [{ count: 2, questionIds: [QUESTION_1, QUESTION_2] }],
      topics: [{ id: TOPIC_1 }],
    });
    await send({ method: 'GET', url: `${BASE}/questions/weekly` });
    expect(api.feedbackPort.calls.map((call) => call.args[2])).toEqual(['2026-12-02', undefined]);
    const bad = await send({ method: 'GET', url: `${BASE}/questions/weekly?week=02-12-2026` });
    expect(bad.statusCode).toBe(400);
  });

  it('pages topics and documents with an opaque cursor', async () => {
    const first = await send({ method: 'GET', url: `${BASE}/topics?status=open&limit=1` });
    const body = first.json<{ items: unknown[]; nextCursor: string }>();
    expect(body.items).toEqual([topicDto()]);
    await send({
      method: 'GET',
      url: `${BASE}/topics?cursor=${encodeURIComponent(body.nextCursor)}`,
    });
    const documents = await send({ method: 'GET', url: `${BASE}/documents?status=in_review` });
    expect(documents.json<{ nextCursor: string }>().nextCursor).toEqual(expect.any(String));
    expect(api.feedbackPort.calls.map((call) => call.args[2])).toEqual([
      { status: 'open', limit: 1, before: undefined },
      { status: undefined, limit: 50, before: TOPIC_1 },
      { status: 'in_review', limit: 50, before: undefined },
    ]);
    for (const url of [`${BASE}/topics?cursor=garbage`, `${BASE}/documents?status=published`]) {
      expect((await send({ method: 'GET', url })).statusCode).toBe(400);
    }
  });

  it('passes topic changes, assignments and moves through with the validated bodies', async () => {
    await send({
      method: 'POST',
      url: `${BASE}/topics`,
      payload: { name: 'ที่จอดรถ', notes: 'ถามบ่อย', questionIds: [QUESTION_1] },
    });
    await send({ method: 'PATCH', url: TOPIC, payload: { notes: null } });
    await send({
      method: 'POST',
      url: `${TOPIC}/questions`,
      payload: { questionIds: [QUESTION_2] },
    });
    await send({ method: 'POST', url: `${TOPIC}/dismiss` });
    await send({ method: 'POST', url: `${TOPIC}/reopen` });
    expect(api.feedbackPort.calls.map((call) => [call.method, ...call.args.slice(2)])).toEqual([
      ['createTopic', { name: 'ที่จอดรถ', notes: 'ถามบ่อย', questionIds: [QUESTION_1] }],
      ['updateTopic', TOPIC_1, { notes: null }],
      ['assignQuestions', TOPIC_1, [QUESTION_2]],
      ['moveTopic', TOPIC_1, 'dismiss'],
      ['moveTopic', TOPIC_1, 'reopen'],
    ]);
    for (const [method, url, payload] of [
      ['POST', `${TOPIC}/questions`, { questionIds: [] }],
      ['POST', `${TOPIC}/questions`, { questionIds: ['not-a-uuid'] }],
      ['POST', `${BASE}/topics`, { name: 'x', status: 'resolved' }],
      ['PATCH', TOPIC, { status: 'resolved' }],
    ] as const) {
      expect((await send({ method, url, payload })).statusCode).toBe(400);
    }
    expect(api.feedbackPort.calls).toHaveLength(5);
  });

  it('returns a topic with its questions and drafts, and a document with its sources', async () => {
    expect((await send({ method: 'GET', url: TOPIC })).json()).toMatchObject({
      status: 'drafting',
      questions: [{ id: QUESTION_1 }],
      documents: [{ id: GAP_DOCUMENT_1 }],
    });
    expect((await send({ method: 'GET', url: DOCUMENT })).json()).toMatchObject({
      status: 'in_review',
      topic: { id: TOPIC_1, status: 'in_review' },
      sources: [{ id: QUESTION_1 }, { id: QUESTION_2 }],
    });
  });

  it('drafts, edits, submits and discards with the validated bodies', async () => {
    await send({ method: 'POST', url: `${BASE}/documents`, payload: DRAFT });
    await send({ method: 'PATCH', url: DOCUMENT, payload: { kind: 'policy' } });
    await send({ method: 'POST', url: `${DOCUMENT}/submit` });
    await send({ method: 'POST', url: `${DOCUMENT}/discard` });
    expect(api.feedbackPort.calls.map((call) => [call.method, ...call.args.slice(2)])).toEqual([
      ['createDocument', DRAFT],
      ['updateDocument', GAP_DOCUMENT_1, { kind: 'policy' }],
      ['submitDocument', GAP_DOCUMENT_1],
      ['discardDocument', GAP_DOCUMENT_1],
    ]);
    for (const payload of [
      { ...DRAFT, kind: 'testimonial' },
      { ...DRAFT, sourceQuestionIds: [] },
      { ...DRAFT, body: 'a'.repeat(40_001) },
      { ...DRAFT, status: 'approved' },
    ]) {
      expect((await send({ method: 'POST', url: `${BASE}/documents`, payload })).statusCode).toBe(
        400,
      );
    }
    expect(api.feedbackPort.calls).toHaveLength(4);
  });

  it('decides with the comment, which request-changes requires', async () => {
    const approved = await send({
      method: 'POST',
      url: `${DOCUMENT}/approve`,
      payload: { comment: 'ถูกต้อง' },
    });
    expect(approved.json()).toMatchObject({
      status: 'approved',
      brandDocumentId: '01938f3e-0000-7000-8000-00000000fbd1',
    });
    await send({
      method: 'POST',
      url: `${DOCUMENT}/request-changes`,
      payload: { comment: 'ใส่ค่าจอดรถ' },
    });
    expect(api.feedbackPort.calls.map((call) => call.args[3])).toEqual([
      { outcome: 'approve', comment: 'ถูกต้อง' },
      { outcome: 'request_changes', comment: 'ใส่ค่าจอดรถ' },
    ]);
    for (const [path, payload] of [
      ['request-changes', {}],
      ['request-changes', { comment: '' }],
      ['approve', { comment: 'ก'.repeat(2_001) }],
    ] as const) {
      expect((await send({ method: 'POST', url: `${DOCUMENT}/${path}`, payload })).statusCode).toBe(
        400,
      );
    }
    expect(api.feedbackPort.calls).toHaveLength(2);
  });

  it.each([
    ['NOT_FOUND', 404],
    ['CONFLICT', 409],
    ['VALIDATION_FAILED', 400],
  ] as const)('turns a module %s into %d without leaking the message', async (code, status) => {
    api.feedbackPort.next = err(new AppError(code, 'secret internal detail'));
    const response = await send({ method: 'POST', url: `${DOCUMENT}/submit` });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code });
    expect(response.body).not.toContain('secret internal detail');
  });
});
