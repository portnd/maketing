import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import { ApiProblem } from './problem';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const X = '01938f3e-0000-7000-8000-000000000003';
const Q = '01938f3e-0000-7000-8000-000000000004';
const F = `/v1/tenants/${T}/brands/${B}/feedback`;

interface Recorded {
  method: string;
  url: URL;
  body: unknown;
}

function fakeApi(respond: (request: Recorded) => Response = () => Response.json({ items: [] })) {
  const calls: Recorded[] = [];
  const api = createApiClient({
    baseUrl: new URL('http://api.internal:8080/'),
    accessToken: 'token-123',
    fetch: async (request: Request) => {
      const text = await request.text();
      const recorded = {
        method: request.method,
        url: new URL(request.url),
        body: text === '' ? undefined : (JSON.parse(text) as unknown),
      };
      calls.push(recorded);
      return respond(recorded);
    },
  });
  return { api: api.feedback, calls };
}

type Feedback = ReturnType<typeof fakeApi>['api'];

const where = (call: Recorded | undefined) =>
  `${call?.method ?? ''} ${call?.url.pathname ?? ''}${call?.url.search ?? ''}`;

describe('feedback client', () => {
  it.each<[string, (api: Feedback) => Promise<unknown>, string]>([
    ['listTopics', (api) => api.listTopics(T, B), `GET ${F}/topics?limit=100`],
    ['listDocuments', (api) => api.listDocuments(T, B), `GET ${F}/documents?limit=100`],
    [
      'listDocuments in review',
      (api) => api.listDocuments(T, B, { status: 'in_review' }),
      `GET ${F}/documents?limit=100&status=in_review`,
    ],
  ])('%s reads the first page', async (_name, call, expected) => {
    const { api, calls } = fakeApi();
    expect(await call(api)).toEqual([]);
    expect(where(calls[0])).toBe(expected);
  });

  it.each<[string, (api: Feedback) => Promise<unknown>, string, unknown]>([
    ['weeklyGroups', (api) => api.weeklyGroups(T, B), `GET ${F}/questions/weekly`, undefined],
    [
      'weeklyGroups for a week',
      (api) => api.weeklyGroups(T, B, '2026-11-25'),
      `GET ${F}/questions/weekly?week=2026-11-25`,
      undefined,
    ],
    [
      'createTopic',
      (api) => api.createTopic(T, B, { name: 'ที่จอดรถ', questionIds: [Q] }),
      `POST ${F}/topics`,
      { name: 'ที่จอดรถ', questionIds: [Q] },
    ],
    [
      'dismiss a topic',
      (api) => api.moveTopic(T, B, X, 'dismiss'),
      `POST ${F}/topics/${X}/dismiss`,
      undefined,
    ],
    [
      'reopen a topic',
      (api) => api.moveTopic(T, B, X, 'reopen'),
      `POST ${F}/topics/${X}/reopen`,
      undefined,
    ],
    ['getDocument', (api) => api.getDocument(T, B, X), `GET ${F}/documents/${X}`, undefined],
    [
      'approve without a comment',
      (api) => api.decideDocument(T, B, X, 'approve'),
      `POST ${F}/documents/${X}/approve`,
      {},
    ],
    [
      'approve with a comment',
      (api) => api.decideDocument(T, B, X, 'approve', 'ถูกต้อง'),
      `POST ${F}/documents/${X}/approve`,
      { comment: 'ถูกต้อง' },
    ],
    [
      'request changes',
      (api) => api.decideDocument(T, B, X, 'request_changes', 'ใส่ค่าจอดรถ'),
      `POST ${F}/documents/${X}/request-changes`,
      { comment: 'ใส่ค่าจอดรถ' },
    ],
    [
      'request changes without a comment (the API refuses it)',
      (api) => api.decideDocument(T, B, X, 'request_changes'),
      `POST ${F}/documents/${X}/request-changes`,
      { comment: '' },
    ],
  ])('%s calls the API with the body', async (_name, call, expected, body) => {
    const { api, calls } = fakeApi(() => Response.json({ id: X }));
    expect(await call(api)).toEqual({ id: X });
    expect(where(calls[0])).toBe(expected);
    expect(calls[0]?.body).toEqual(body);
  });

  it('turns a refusal into an ApiProblem', async () => {
    const { api } = fakeApi(() =>
      Response.json(
        { code: 'CONFLICT', title: 'conflict', status: 409, requestId: 'req-1' },
        { status: 409, headers: { 'content-type': 'application/problem+json' } },
      ),
    );
    await expect(api.decideDocument(T, B, X, 'approve')).rejects.toBeInstanceOf(ApiProblem);
  });
});
