import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import { ApiProblem } from './problem';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const L = `/v1/tenants/${T}/brands/${B}/launch`;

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
  return { api: api.launch, calls };
}

type Launch = ReturnType<typeof fakeApi>['api'];

const where = (call: Recorded | undefined) =>
  `${call?.method ?? ''} ${call?.url.pathname ?? ''}${call?.url.search ?? ''}`;

const notFound = (reason: string) =>
  Response.json(
    { status: 404, code: 'NOT_FOUND', requestId: 'r-1', details: { reason } },
    { status: 404 },
  );

describe('launch client', () => {
  it.each<[string, (api: Launch) => Promise<unknown>, string, unknown]>([
    ['getProject', (api) => api.getProject(T, B), `GET ${L}`, undefined],
    [
      'saveIntake',
      (api) =>
        api.saveIntake(T, B, {
          goals: ['g'],
          audiences: [{ audience: 'b2c', primaryConversion: 'line_add', description: 'd' }],
        }),
      `PUT ${L}/intake`,
      {
        goals: ['g'],
        audiences: [{ audience: 'b2c', primaryConversion: 'line_add', description: 'd' }],
      },
    ],
    ['approveIntake', (api) => api.approveIntake(T, B), `POST ${L}/intake/approve`, undefined],
    [
      'reopen',
      (api) => api.reopen(T, B, { to: 'intake', reason: 'brief_changed' }),
      `POST ${L}/reopen`,
      { to: 'intake', reason: 'brief_changed' },
    ],
    ['startStrategy', (api) => api.startStrategy(T, B), `POST ${L}/strategy/start`, undefined],
  ])('%s calls the API as documented', async (_name, call, expected, body) => {
    const { api, calls } = fakeApi(() => Response.json({ ok: true }));
    await call(api);
    expect(where(calls[0])).toBe(expected);
    expect(calls[0]?.body).toEqual(body);
  });

  it('reads no project as null, and every other 404 as a problem', async () => {
    expect(
      await fakeApi(() => notFound('launch_project_not_found')).api.getProject(T, B),
    ).toBeNull();
    await expect(
      fakeApi(() =>
        Response.json({ status: 404, code: 'NOT_FOUND' }, { status: 404 }),
      ).api.getProject(T, B),
    ).rejects.toBeInstanceOf(ApiProblem);
  });

  it('throws an ApiProblem with the reason when the API refuses', async () => {
    const { api } = fakeApi(() =>
      Response.json(
        { status: 409, code: 'CONFLICT', details: { reason: 'research_not_approved' } },
        { status: 409 },
      ),
    );
    await expect(api.startStrategy(T, B)).rejects.toMatchObject({
      status: 409,
      reason: 'research_not_approved',
    });
  });
});
