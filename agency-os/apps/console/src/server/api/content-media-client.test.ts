import { describe, expect, it } from 'vitest';
import { BRAND, IMAGE_ID, imageFile, ITEM, TENANT } from '../../../test/content-media-fixtures';
import { createApiClient } from './client';

const C = `/v1/tenants/${TENANT}/brands/${BRAND}/content`;

function fakeApi(respond: () => Response) {
  const calls: string[][] = [];
  const api = createApiClient({
    baseUrl: new URL('http://api.internal:8080/'),
    accessToken: 'token-123',
    fetch: async (request: Request) => {
      const url = new URL(request.url);
      calls.push([
        `${request.method} ${url.pathname}${url.search}`,
        await request.text(),
        request.headers.get('authorization') ?? '',
        request.headers.get('range') ?? '',
        request.headers.get('content-type') ?? '',
      ]);
      return respond();
    },
  });
  return { api: api.contentMedia, calls };
}

const bodyOf = (text: string) => new Blob([text]).stream();

describe('content media client', () => {
  it('reads and sets the files of a post', async () => {
    const { api, calls } = fakeApi(() => Response.json({ items: [imageFile()] }));
    expect(await api.itemMedia(TENANT, BRAND, ITEM)).toEqual([imageFile()]);
    expect(await api.library(TENANT, BRAND)).toEqual([imageFile()]);
    await api.setItemMedia(TENANT, BRAND, ITEM, [IMAGE_ID]);
    expect(calls.map(([where, body]) => [where, body])).toEqual([
      [`GET ${C}/items/${ITEM}/media`, ''],
      [`GET ${C}/media?limit=24`, ''],
      [`PUT ${C}/items/${ITEM}/media`, JSON.stringify({ assetIds: [IMAGE_ID] })],
    ]);
  });

  it('reads the review of the files and records a person’s own', async () => {
    const state = { status: 'missing', hasSound: true };
    const { api, calls } = fakeApi(() => Response.json(state));
    expect(await api.review(TENANT, BRAND, ITEM)).toEqual(state);
    await api.recordReview(TENANT, BRAND, ITEM, { sound: 'good', fixes: [] });
    expect(calls.map(([where, body]) => [where, body])).toEqual([
      [`GET ${C}/items/${ITEM}/media-review`, ''],
      [
        `POST ${C}/items/${ITEM}/media-review`,
        JSON.stringify({ reviewer: 'person', sound: 'good', fixes: [] }),
      ],
    ]);
  });

  it('streams a file up and down with the user token', async () => {
    const up = fakeApi(() => Response.json(imageFile(), { status: 201 }));
    expect(await up.api.upload(TENANT, BRAND, 'real', bodyOf('bytes'))).toEqual(imageFile());
    expect(up.calls).toEqual([
      [
        `POST ${C}/media/files?origin=real`,
        'bytes',
        'Bearer token-123',
        '',
        'application/octet-stream',
      ],
    ]);

    const down = fakeApi(() => new Response('by', { status: 206 }));
    expect(await (await down.api.open(TENANT, BRAND, IMAGE_ID, 'bytes=0-1')).text()).toBe('by');
    await down.api.open(TENANT, BRAND, IMAGE_ID, undefined);
    expect(down.calls.map((call) => [call[0], call[3]])).toEqual([
      [`GET ${C}/media/${IMAGE_ID}/content`, 'bytes=0-1'],
      [`GET ${C}/media/${IMAGE_ID}/content`, ''],
    ]);
  });

  it('opens the ZIP of an approved set', async () => {
    const { api, calls } = fakeApi(() => new Response('PK'));
    expect(await (await api.archive(TENANT, BRAND, ITEM)).text()).toBe('PK');
    expect(calls.map(([where]) => where)).toEqual([`GET ${C}/items/${ITEM}/media/archive`]);
  });

  it('turns refusals into problems, also when the body is not JSON', async () => {
    const problem = { status: 409, code: 'CONFLICT', details: { reason: 'one_video' } };
    const { api } = fakeApi(() => Response.json(problem, { status: 409 }));
    await expect(api.setItemMedia(TENANT, BRAND, ITEM, [])).rejects.toMatchObject({
      reason: 'one_video',
    });
    const broken = fakeApi(() => new Response('<html>', { status: 502 }));
    await expect(broken.api.upload(TENANT, BRAND, 'real', bodyOf('x'))).rejects.toMatchObject({
      status: 502,
      code: 'UNEXPECTED_RESPONSE',
    });
  });
});
