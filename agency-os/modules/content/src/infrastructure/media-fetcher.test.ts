import { describe, expect, it, vi } from 'vitest';
import { collect } from '../../test/media-files.js';
import { createMediaFetcher } from './media-fetcher.js';

const url = new URL('https://export-download.canva.com/1.jpg');
const answering = (response: Response) =>
  vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(response));

describe('media fetcher', () => {
  it('streams the export and refuses to follow a redirect', async () => {
    const send = answering(new Response('bytes'));
    const body = await createMediaFetcher({ fetch: send }).fetch(url);
    expect(body.ok && (await collect(body.value)).toString()).toBe('bytes');
    expect(send.mock.calls[0]?.[0]).toBe(url);
    expect(send.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error' });
  });

  it.each([
    [new Response('gone', { status: 403 }), 'VALIDATION_FAILED'],
    [new Response('down', { status: 503 }), 'DEPENDENCY_UNAVAILABLE'],
    [new Response(null, { status: 204 }), 'VALIDATION_FAILED'],
  ])('explains a refusal (%#)', async (response, code) => {
    const body = await createMediaFetcher({ fetch: answering(response) }).fetch(url);
    expect(!body.ok && body.error.code).toBe(code);
  });

  it('reports a host it cannot reach', async () => {
    const send = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'));
    const body = await createMediaFetcher({ fetch: send, timeoutMs: 10 }).fetch(url);
    expect(!body.ok && body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
  });

  it('uses the global fetch by default', async () => {
    const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('x'));
    expect((await createMediaFetcher().fetch(url)).ok).toBe(true);
    expect(send).toHaveBeenCalledOnce();
  });
});
