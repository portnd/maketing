import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import { ApiProblem } from './problem';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const X = '01938f3e-0000-7000-8000-000000000003';
const R = `/v1/tenants/${T}/brands/${B}/research`;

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
  return { api: api.research, calls };
}

type Research = ReturnType<typeof fakeApi>['api'];

const where = (call: Recorded | undefined) =>
  `${call?.method ?? ''} ${call?.url.pathname ?? ''}${call?.url.search ?? ''}`;

describe('research client', () => {
  const SCOPE = {
    goals: ['g'],
    audiences: [
      { audience: 'b2c' as const, primaryConversion: 'line_add' as const, description: 'd' },
    ],
  };
  it.each<[string, (api: Research) => Promise<unknown>, string, unknown]>([
    ['getProgram', (api) => api.getProgram(T, B), `GET ${R}`, undefined],
    ['saveScope', (api) => api.saveScope(T, B, SCOPE), `PUT ${R}/scope`, SCOPE],
    [
      'set a waiver',
      (api) => api.setPerformanceWaiver(T, B, 'ยังไม่มีเว็บเดิมให้วัด'),
      `PUT ${R}/performance/waiver`,
      { reason: 'ยังไม่มีเว็บเดิมให้วัด' },
    ],
    [
      'clear the waiver',
      (api) => api.setPerformanceWaiver(T, B, null),
      `PUT ${R}/performance/waiver`,
      { reason: null },
    ],
    ['dossier', (api) => api.dossier(T, B), `GET ${R}/dossier`, undefined],
    ['submit', (api) => api.submit(T, B), `POST ${R}/submit`, undefined],
    [
      'approve',
      (api) => api.decide(T, B, 'approve', undefined),
      `POST ${R}/decide`,
      { decision: 'approve' },
    ],
    [
      'reject with a note',
      (api) => api.decide(T, B, 'reject', 'เพิ่มคู่แข่ง'),
      `POST ${R}/decide`,
      { decision: 'reject', note: 'เพิ่มคู่แข่ง' },
    ],
    [
      'reopen',
      (api) => api.reopen(T, B, 'new_evidence'),
      `POST ${R}/reopen`,
      { reason: 'new_evidence' },
    ],
    ['listKeywords', (api) => api.listKeywords(T, B), `GET ${R}/keywords?limit=2000`, undefined],
    ['listCompetitors', (api) => api.listCompetitors(T, B), `GET ${R}/competitors`, undefined],
    [
      'sendToContent',
      (api) => api.sendToContent(T, B, X),
      `POST ${R}/opportunities/${X}/send-to-content`,
      undefined,
    ],
    ['geo', (api) => api.geo(T, B), `GET ${R}/geo`, undefined],
    [
      'captureGeoBaseline',
      (api) => api.captureGeoBaseline(T, B),
      `POST ${R}/geo/baseline`,
      undefined,
    ],
    ['performance', (api) => api.performance(T, B), `GET ${R}/performance`, undefined],
    [
      'requestPerformanceRun',
      (api) => api.requestPerformanceRun(T, B, 'desktop'),
      `POST ${R}/performance/runs`,
      { strategy: 'desktop' },
    ],
  ])('%s calls the API as documented', async (_name, call, expected, body) => {
    const { api, calls } = fakeApi(() => Response.json({ ok: true }));
    await call(api);
    expect(where(calls[0])).toBe(expected);
    expect(calls[0]?.body).toEqual(body);
  });

  it('lists opportunities as their items', async () => {
    const { api } = fakeApi(() => Response.json({ items: [{ id: X }] }));
    expect(await api.listOpportunities(T, B)).toEqual([{ id: X }]);
  });

  it('throws an ApiProblem with the reason when the API refuses', async () => {
    const { api } = fakeApi(() =>
      Response.json(
        { status: 409, code: 'CONFLICT', details: { reason: 'dossier_checks_failed' } },
        { status: 409 },
      ),
    );
    await expect(api.submit(T, B)).rejects.toMatchObject({
      status: 409,
      reason: 'dossier_checks_failed',
    });
    await expect(api.captureGeoBaseline(T, B)).rejects.toBeInstanceOf(ApiProblem);
    await expect(api.getProgram(T, B)).rejects.toBeInstanceOf(ApiProblem);
  });
});
