import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import { ApiProblem } from './problem';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const X = '01938f3e-0000-7000-8000-000000000003';
const I = `/v1/tenants/${T}/brands/${B}/insight`;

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
  return { api: api.insight, calls };
}

type Insight = ReturnType<typeof fakeApi>['api'];

const where = (call: Recorded | undefined) =>
  `${call?.method ?? ''} ${call?.url.pathname ?? ''}${call?.url.search ?? ''}`;

describe('insight client', () => {
  it.each<[string, (api: Insight) => Promise<unknown>, string]>([
    ['listEvidence', (api) => api.listEvidence(T, B), `GET ${I}/evidence?limit=200`],
    ['listFindings', (api) => api.listFindings(T, B), `GET ${I}/findings?limit=200`],
    ['listPersonas', (api) => api.listPersonas(T, B), `GET ${I}/personas?limit=200`],
  ])('%s reads the first page', async (_name, call, expected) => {
    const { api, calls } = fakeApi();
    expect(await call(api)).toEqual([]);
    expect(where(calls[0])).toBe(expected);
  });

  it.each<[string, (api: Insight) => Promise<unknown>, string, unknown]>([
    ['personaLeads', (api) => api.personaLeads(T, B), `GET ${I}/persona-leads`, undefined],
    [
      'confirm a persona',
      (api) => api.decidePersona(T, B, X, 'approve', undefined),
      `POST ${I}/personas/${X}/confirm`,
      {},
    ],
    [
      'reject a persona with a note',
      (api) => api.decidePersona(T, B, X, 'reject', 'กว้างไป'),
      `POST ${I}/personas/${X}/reject`,
      { note: 'กว้างไป' },
    ],
    [
      'retirePersona',
      (api) => api.retirePersona(T, B, X),
      `POST ${I}/personas/${X}/retire`,
      undefined,
    ],
  ])('%s calls its route', async (_name, call, expected, body) => {
    const { api, calls } = fakeApi(() => Response.json({ id: X }));
    expect(await call(api)).toEqual({ id: X });
    expect(where(calls[0])).toBe(expected);
    expect(calls[0]?.body).toEqual(body);
  });

  it('turns a refusal into an ApiProblem', async () => {
    const { api } = fakeApi(() =>
      Response.json({ status: 403, code: 'FORBIDDEN', requestId: 'req-1' }, { status: 403 }),
    );
    await expect(api.decidePersona(T, B, X, 'approve', undefined)).rejects.toEqual(
      new ApiProblem(403, 'FORBIDDEN', 'req-1'),
    );
  });
});
