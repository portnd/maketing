import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import { ApiProblem } from './problem';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const X = '01938f3e-0000-7000-8000-000000000003';
const G = `/v1/tenants/${T}/brands/${B}/growth`;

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
  return { api: api.growth, calls };
}

type Growth = ReturnType<typeof fakeApi>['api'];

const where = (call: Recorded | undefined) =>
  `${call?.method ?? ''} ${call?.url.pathname ?? ''}${call?.url.search ?? ''}`;

describe('growth client', () => {
  it.each<[string, (api: Growth) => Promise<unknown>, string]>([
    ['listTrends', (api) => api.listTrends(T, B), `GET ${G}/trends?limit=200`],
    ['listLessons', (api) => api.listLessons(T, B), `GET ${G}/lessons?limit=200`],
  ])('%s reads the first page', async (_name, call, expected) => {
    const { api, calls } = fakeApi();
    expect(await call(api)).toEqual([]);
    expect(where(calls[0])).toBe(expected);
  });

  it.each<[string, (api: Growth) => Promise<unknown>, string, unknown]>([
    [
      'setTrendStatus',
      (api) => api.setTrendStatus(T, B, X, 'dismissed'),
      `POST ${G}/trends/${X}/status`,
      { status: 'dismissed' },
    ],
    ['scorecard', (api) => api.scorecard(T, B), `GET ${G}/scorecard`, undefined],
    [
      'scorecard for 26 weeks',
      (api) => api.scorecard(T, B, 26),
      `GET ${G}/scorecard?weeks=26`,
      undefined,
    ],
    [
      'approve a lesson',
      (api) => api.decideLesson(T, B, X, 'approve', undefined),
      `POST ${G}/lessons/${X}/approve`,
      {},
    ],
    [
      'reject a lesson with a note',
      (api) => api.decideLesson(T, B, X, 'reject', 'ยังเร็วไป'),
      `POST ${G}/lessons/${X}/reject`,
      { note: 'ยังเร็วไป' },
    ],
    [
      'proposeRetirement',
      (api) => api.proposeRetirement(T, B, X),
      `POST ${G}/lessons/${X}/propose-retirement`,
      undefined,
    ],
    ['getSettings', (api) => api.getSettings(T, B), `GET ${G}/settings`, undefined],
    [
      'saveSettings',
      (api) => api.saveSettings(T, B, { halfLifeWeeks: 4 }),
      `PUT ${G}/settings`,
      { halfLifeWeeks: 4 },
    ],
    ['recommendations', (api) => api.recommendations(T, B), `GET ${G}/recommendations`, undefined],
    [
      'findExamples',
      (api) => api.findExamples(T, B, { topic: 'นอนไม่หลับ', goal: 'line_add' }),
      `POST ${G}/examples`,
      { topic: 'นอนไม่หลับ', goal: 'line_add' },
    ],
  ])('%s calls its route', async (_name, call, expected, body) => {
    const { api, calls } = fakeApi(() => Response.json({ id: X }));
    expect(await call(api)).toEqual({ id: X });
    expect(where(calls[0])).toBe(expected);
    expect(calls[0]?.body).toEqual(body);
  });

  it('turns a refusal into an ApiProblem', async () => {
    const { api } = fakeApi(() =>
      Response.json({ status: 409, code: 'CONFLICT', requestId: 'req-1' }, { status: 409 }),
    );
    await expect(api.proposeRetirement(T, B, X)).rejects.toEqual(
      new ApiProblem(409, 'CONFLICT', 'req-1'),
    );
  });
});
