import { describe, expect, it } from 'vitest';
import { BRAND, ITEM, TENANT } from '../../../test/content-media-fixtures';
import { createApiClient } from './client';

const C = `/v1/tenants/${TENANT}/brands/${BRAND}/content`;

function fakeApi(body: unknown, status = 200) {
  const calls: string[] = [];
  const api = createApiClient({
    baseUrl: new URL('http://api.internal:8080/'),
    accessToken: 'token-123',
    fetch: async (request: Request) => {
      const { pathname } = new URL(request.url);
      calls.push(`${request.method} ${pathname} ${await request.text()}`.trim());
      return Response.json(body, { status });
    },
  });
  return { api: api.contentProduction, calls };
}

describe('content production client', () => {
  it('reads the queue, one order and the ideas', async () => {
    const { api, calls } = fakeApi({ jobs: [{ id: 'j' }], job: null, batch: null });
    expect(await api.queue(TENANT, BRAND)).toEqual([{ id: 'j' }]);
    expect(await api.job(TENANT, BRAND, ITEM)).toBeNull();
    expect(await api.ideas(TENANT, BRAND)).toMatchObject({ batch: null });
    expect(calls).toEqual([
      `GET ${C}/production`,
      `GET ${C}/items/${ITEM}/production`,
      `GET ${C}/ideas`,
    ]);
  });

  it('orders and takes orders back', async () => {
    const { api, calls } = fakeApi({});
    await api.order(TENANT, BRAND, ITEM);
    await api.cancel(TENANT, BRAND, ITEM);
    await api.askForIdeas(TENANT, BRAND);
    await api.cancelIdeas(TENANT, BRAND);
    await api.orderIdeas(TENANT, BRAND, [ITEM]);
    await api.orderIdeas(TENANT, BRAND, [ITEM], 'cutout-poster');
    expect(calls).toEqual([
      `PUT ${C}/items/${ITEM}/production {}`,
      `POST ${C}/items/${ITEM}/production/cancel`,
      `PUT ${C}/ideas/research`,
      `POST ${C}/ideas/research/cancel`,
      `POST ${C}/ideas/order {"ideaIds":["${ITEM}"]}`,
      `POST ${C}/ideas/order {"ideaIds":["${ITEM}"],"style":"cutout-poster"}`,
    ]);
  });

  it('turns a refusal into a problem with its reason', async () => {
    const { api } = fakeApi(
      { status: 409, code: 'CONFLICT', details: { reason: 'not_queued' } },
      409,
    );
    await expect(api.cancel(TENANT, BRAND, ITEM)).rejects.toMatchObject({ reason: 'not_queued' });
  });
});
