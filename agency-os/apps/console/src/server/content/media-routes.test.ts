import { describe, expect, it, vi } from 'vitest';
import { BRAND, IMAGE_ID, imageFile, ITEM, TENANT } from '../../../test/content-media-fixtures';
import type { ApiClient } from '../api/client';
import type { ContentMediaClient } from '../api/content-media-client';
import { ApiProblem } from '../api/problem';
import { receiveMedia, serveArchive, serveMedia } from './media-routes';

const APP = 'https://app.example.test';
const ids = { tenantId: TENANT, brandId: BRAND, assetId: IMAGE_ID };
const apiWith = (contentMedia: Partial<ContentMediaClient>) =>
  ({ contentMedia }) as unknown as ApiClient;
/** A failed answer as Next.js hands it over: one branch of a tee, which no cancel ever settles. */
const teed = (status: number) => {
  const [branch] = new ReadableStream({
    start: (c) => {
      c.enqueue(new TextEncoder().encode('x'));
    },
  }).tee();
  return new Response(branch, { status });
};
const soon = <T>(answer: Promise<T>) =>
  Promise.race([
    answer,
    new Promise<'stuck'>((r) =>
      setTimeout(() => {
        r('stuck');
      }, 500),
    ),
  ]);

describe('serveMedia', () => {
  const serving = (response: Response) => {
    const open = vi.fn<ContentMediaClient['open']>().mockResolvedValue(response);
    return { open, api: apiWith({ open }) };
  };

  it('passes one range through and only the headers that matter', async () => {
    const { open, api } = serving(
      new Response('2345', {
        status: 206,
        headers: {
          'content-type': 'video/mp4',
          'content-length': '4',
          'content-range': 'bytes 2-5/10',
          'accept-ranges': 'bytes',
          'set-cookie': 'a=b',
        },
      }),
    );
    const response = await serveMedia(api, ids, 'bytes=2-5');
    expect(open).toHaveBeenCalledWith(TENANT, BRAND, IMAGE_ID, 'bytes=2-5');
    expect([response.status, await response.text()]).toEqual([206, '2345']);
    expect(Object.fromEntries(response.headers)).toEqual({
      'accept-ranges': 'bytes',
      'cache-control': 'private, max-age=3600, immutable',
      'content-length': '4',
      'content-range': 'bytes 2-5/10',
      'content-security-policy': "default-src 'none'; sandbox",
      'content-type': 'video/mp4',
      'x-content-type-options': 'nosniff',
    });
  });

  it('answers 416 as it is and hides every other failure', async () => {
    for (const [given, expected, shown] of [
      [416, 416, 'secret'],
      [401, 401, ''],
      [403, 403, ''],
      [404, 404, ''],
      [500, 502, ''],
    ] as const) {
      const response = await serveMedia(
        serving(new Response('secret', { status: given })).api,
        ids,
        null,
      );
      expect(response.status).toBe(expected);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).toBe(shown);
    }
  });

  it('answers a failure at once, even when its body can never be cancelled', async () => {
    const answer = await soon(serveMedia(serving(teed(500)).api, ids, null));
    expect(answer === 'stuck' ? answer : answer.status).toBe(502);
  });

  it('asks the API nothing without a session or for an id that is not one', async () => {
    const { open, api } = serving(new Response(''));
    expect((await serveMedia(undefined, ids, null)).status).toBe(401);
    expect((await serveMedia(api, { ...ids, assetId: '..' }, null)).status).toBe(404);
    expect(open).not.toHaveBeenCalled();
  });
});

describe('serveArchive', () => {
  const set = { tenantId: TENANT, brandId: BRAND, itemId: ITEM };
  const serving = (response: Response) => {
    const archive = vi.fn<ContentMediaClient['archive']>().mockResolvedValue(response);
    return { archive, api: apiWith({ archive }) };
  };

  it('passes the ZIP on with its name and size, and nothing else', async () => {
    const { archive, api } = serving(
      new Response('PK', {
        headers: {
          'content-type': 'application/zip',
          'content-length': '2',
          'content-disposition': 'attachment; filename="set.zip"',
          'set-cookie': 'a=b',
        },
      }),
    );
    const response = await serveArchive(api, set);
    expect(archive).toHaveBeenCalledWith(TENANT, BRAND, ITEM);
    expect([response.status, await response.text()]).toEqual([200, 'PK']);
    const headers = Object.fromEntries(response.headers);
    expect(headers).toMatchObject({
      'content-type': 'application/zip',
      'content-length': '2',
      'content-disposition': 'attachment; filename="set.zip"',
      'cache-control': 'no-store',
    });
    expect(headers).not.toHaveProperty('set-cookie');
  });

  it('serves a ZIP whose size is not known yet', async () => {
    const response = await serveArchive(serving(new Response('PK')).api, set);
    expect(response.headers.has('content-length')).toBe(false);
  });

  it('answers a failure at once, even when its body can never be cancelled', async () => {
    const answer = await soon(serveArchive(serving(teed(500)).api, set));
    expect(answer === 'stuck' ? answer : answer.status).toBe(502);
  });

  it('hides what went wrong, and asks nothing without a session or a real id', async () => {
    for (const [given, expected] of [
      [409, 409],
      [404, 404],
      [500, 502],
    ] as const) {
      const response = await serveArchive(
        serving(new Response('secret', { status: given })).api,
        set,
      );
      expect([response.status, await response.text()]).toEqual([expected, '']);
    }
    const { archive, api } = serving(new Response(''));
    expect((await serveArchive(undefined, set)).status).toBe(401);
    expect((await serveArchive(api, { ...set, itemId: '..' })).status).toBe(404);
    expect(archive).not.toHaveBeenCalled();
  });
});

describe('receiveMedia', () => {
  const post = (query = '?origin=real', headers: Record<string, string> = { origin: APP }) =>
    new Request(`${APP}/content-media/${TENANT}/${BRAND}${query}`, {
      method: 'POST',
      headers,
      body: 'bytes',
    });

  it('streams a file from our own page to the library', async () => {
    const upload = vi.fn<ContentMediaClient['upload']>().mockResolvedValue(imageFile());
    const response = await receiveMedia(apiWith({ upload }), ids, post(), APP);
    expect([response.status, await response.json()]).toEqual([201, { id: IMAGE_ID }]);
    expect(upload.mock.calls[0]?.slice(0, 3)).toEqual([TENANT, BRAND, 'real']);
  });

  it('refuses another site, no session and bad input before the API', async () => {
    const upload = vi.fn<ContentMediaClient['upload']>();
    const api = apiWith({ upload });
    const status = async (...args: Parameters<typeof receiveMedia>) =>
      (await receiveMedia(...args)).status;
    expect(await status(api, ids, post('?origin=real', { origin: 'https://evil.test' }), APP)).toBe(
      403,
    );
    expect(await status(api, ids, post('?origin=real', {}), APP)).toBe(403);
    expect(await status(undefined, ids, post(), APP)).toBe(401);
    expect(await status(api, ids, post('?origin=stock'), APP)).toBe(400);
    expect(await status(api, { ...ids, brandId: 'x' }, post(), APP)).toBe(400);
    const empty = new Request(`${APP}/?origin=real`, { method: 'POST', headers: { origin: APP } });
    expect(await status(api, ids, empty, APP)).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });

  it('explains a refusal in Thai', async () => {
    const answer = async (error: Error) => {
      const upload = vi.fn<ContentMediaClient['upload']>().mockRejectedValue(error);
      const response = await receiveMedia(apiWith({ upload }), ids, post(), APP);
      return [response.status, ((await response.json()) as { message: string }).message] as const;
    };
    expect(await answer(new ApiProblem(400, 'VALIDATION_FAILED', undefined))).toEqual([
      400,
      expect.stringContaining('JPG'),
    ]);
    expect(
      await answer(new ApiProblem(409, 'CONFLICT', undefined, 'storage_quota_reached')),
    ).toEqual([409, expect.stringContaining('เต็ม')]);
    expect(await answer(new ApiProblem(503, 'CONFIG_INVALID', undefined))).toEqual([
      502,
      expect.any(String),
    ]);
    expect(await answer(new TypeError('fetch failed'))).toEqual([
      502,
      expect.stringContaining('ลองใหม่'),
    ]);
  });
});
