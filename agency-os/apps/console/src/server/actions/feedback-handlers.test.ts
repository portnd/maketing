import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import type { FeedbackClient } from '../api/feedback-client';
import { ApiProblem } from '../api/problem';
import { createTopic, feedbackPath, moveTopic, reviewGapDocument } from './feedback-handlers';
import { parseGapReviewForm, parseTopicForm } from './feedback-inputs';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const X = '01938f3e-0000-7000-8000-000000000003';
const Q1 = '01938f3e-0000-7000-8000-000000000004';
const Q2 = '01938f3e-0000-7000-8000-000000000005';
const BASE = `/t/${T}/brands/${B}/feedback`;

function stubApi(overrides: Partial<Record<keyof FeedbackClient, unknown>> = {}) {
  const ok = () => Promise.resolve(undefined);
  const stubs: Record<string, unknown> = {};
  const feedback = new Proxy(stubs, {
    get: (target, name: string) => {
      target[name] ??= overrides[name as keyof FeedbackClient] ?? vi.fn(ok);
      return target[name];
    },
  }) as unknown as FeedbackClient;
  return { api: { feedback } as unknown as ApiClient, feedback };
}

function form(fields: Record<string, string | readonly string[]>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === 'string') data.set(name, value);
    else for (const item of value) data.append(name, item);
  }
  return data;
}

describe('feedback inputs', () => {
  it('reads a topic name and the group questions from hidden fields', () => {
    expect(parseTopicForm(form({ name: '  ที่จอดรถ ', questionId: [Q1, Q2] })).data).toEqual({
      name: 'ที่จอดรถ',
      questionIds: [Q1, Q2],
    });
    const blob = form({ name: 'x' });
    blob.append('questionId', new Blob(['x']));
    expect(parseTopicForm(blob).success).toBe(false);
  });

  it.each([
    ['no name', { name: ' ', questionId: [Q1] }, 'name'],
    ['a name over 120 characters', { name: 'ก'.repeat(121), questionId: [Q1] }, 'name'],
    ['no questions', { name: 'x' }, 'questionIds'],
    ['a question id that is not one', { name: 'x', questionId: ['../x'] }, 'questionIds.0'],
  ])('refuses a topic with %s', (_name, fields, path) => {
    const parsed = parseTopicForm(form(fields));
    expect(parsed.error?.issues[0]?.path.map(String).join('.')).toBe(path);
  });

  it('requires a comment to ask for changes, not to approve', () => {
    expect(parseGapReviewForm(form({ decision: 'approve', comment: ' ' })).data).toEqual({
      decision: 'approve',
      comment: undefined,
    });
    expect(parseGapReviewForm(form({ decision: 'request_changes', comment: '' })).success).toBe(
      false,
    );
    expect(parseGapReviewForm(form({ decision: 'publish' })).success).toBe(false);
  });
});

describe('feedback handlers', () => {
  it('builds the page path', () => {
    expect(feedbackPath(T, B)).toBe(BASE);
    expect(feedbackPath(T, B, '/documents/x')).toBe(`${BASE}/documents/x`);
  });

  it('names a topic from a group and refreshes the page', async () => {
    const { api, feedback } = stubApi();
    const outcome = await createTopic(api, T, B, form({ name: 'ที่จอดรถ', questionId: [Q1] }));
    expect(outcome).toEqual({
      state: { status: 'success', message: 'ตั้งเรื่อง "ที่จอดรถ" แล้ว' },
      revalidate: BASE,
    });
    expect(feedback.createTopic).toHaveBeenCalledWith(T, B, { name: 'ที่จอดรถ', questionIds: [Q1] });
  });

  it('shows field errors and the API refusal in Thai', async () => {
    const { api } = stubApi({
      createTopic: () => Promise.reject(new ApiProblem(409, 'CONFLICT', 'req-1')),
    });
    expect((await createTopic(api, T, B, form({ name: '' }))).state).toMatchObject({
      status: 'error',
      fieldErrors: { name: expect.any(String) as string },
    });
    expect(
      (await createTopic(api, T, B, form({ name: 'x', questionId: [Q1] }))).state,
    ).toMatchObject({ status: 'error' });
  });

  it('dismisses and reopens topics', async () => {
    const { api, feedback } = stubApi();
    expect((await moveTopic(api, T, B, X, 'dismiss')).state).toEqual({
      status: 'success',
      message: 'ปิดเรื่องนี้แล้ว',
    });
    expect((await moveTopic(api, T, B, X, 'reopen')).state).toEqual({
      status: 'success',
      message: 'เปิดเรื่องนี้อีกครั้งแล้ว',
    });
    expect(feedback.moveTopic).toHaveBeenNthCalledWith(1, T, B, X, 'dismiss');
  });

  it('approves into Brand Brain or sends back with the comment', async () => {
    const { api, feedback } = stubApi();
    const approved = await reviewGapDocument(api, T, B, X, form({ decision: 'approve' }));
    expect(approved).toEqual({
      state: { status: 'success', message: 'อนุมัติแล้ว เอกสารเข้า Brand Brain แล้ว' },
      revalidate: `${BASE}/documents/${X}`,
    });
    const back = await reviewGapDocument(
      api,
      T,
      B,
      X,
      form({ decision: 'request_changes', comment: 'ใส่ค่าจอดรถ' }),
    );
    expect(back.state).toEqual({ status: 'success', message: 'ส่งกลับให้แก้ไขแล้ว' });
    expect(feedback.decideDocument).toHaveBeenNthCalledWith(1, T, B, X, 'approve', undefined);
    expect(feedback.decideDocument).toHaveBeenNthCalledWith(
      2,
      T,
      B,
      X,
      'request_changes',
      'ใส่ค่าจอดรถ',
    );
    expect(
      (await reviewGapDocument(api, T, B, X, form({ decision: 'request_changes' }))).state,
    ).toMatchObject({ status: 'error', fieldErrors: { comment: 'กรุณาบอกว่าต้องแก้ไขอะไร' } });
  });

  it.each([
    ['createTopic', (api: ApiClient) => createTopic(api, 'x', B, form({}))],
    ['moveTopic with a bad id', (api: ApiClient) => moveTopic(api, T, B, 'x', 'dismiss')],
    ['moveTopic with a bad move', (api: ApiClient) => moveTopic(api, T, B, X, 'resolve')],
    ['reviewGapDocument', (api: ApiClient) => reviewGapDocument(api, T, B, '1', form({}))],
  ])('refuses bad references before calling the API: %s', async (_name, call) => {
    const { api, feedback } = stubApi();
    expect((await call(api)).state).toMatchObject({ status: 'error' });
    expect(feedback.createTopic).not.toHaveBeenCalled();
    expect(feedback.moveTopic).not.toHaveBeenCalled();
    expect(feedback.decideDocument).not.toHaveBeenCalled();
  });
});
