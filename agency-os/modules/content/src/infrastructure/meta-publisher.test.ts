import { Secret } from '@agency-os/config';
import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { PostTarget } from '../application/publishing-ports.js';
import type { BrandId } from '../domain/content-item.js';
import type { MediaAsset, MediaAssetId } from '../domain/media.js';
import type { PostPlan } from '../domain/publishing.js';
import { createMetaChannelDirectory, createMetaPublisher } from './meta-publisher.js';

interface Call {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly fields: Record<string, string>;
  readonly body: unknown;
}
type Reply = { readonly status?: number; readonly body?: unknown } | Error;

/** A Graph API that answers from a list, in order, and remembers what it was asked. */
function meta(...replies: Reply[]) {
  const calls: Call[] = [];
  const fake: typeof fetch = (input, init = {}) => {
    const { body } = init;
    const address = input instanceof Request ? input.url : input.toString();
    const entries = body instanceof URLSearchParams || body instanceof FormData ? [...body] : [];
    calls.push({
      method: init.method ?? 'GET',
      url: address,
      headers: init.headers as Record<string, string>,
      fields: Object.fromEntries(
        entries.map(([key, value]) => [key, typeof value === 'string' ? value : 'file']),
      ),
      body,
    });
    const reply = replies.shift();
    if (reply === undefined) throw new Error(`Unexpected call to ${address}`);
    if (reply instanceof Error) return Promise.reject(reply);
    const text = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? {});
    return Promise.resolve(new Response(text, { status: reply.status ?? 200 }));
  };
  return { calls, fetch: fake };
}
const refused = (code: number, status = 400): Reply => ({ status, body: { error: { code } } });

const TOKEN = 'page-token';
const target = (channel: PostTarget['channel']): PostTarget => ({
  channel,
  externalId: '100',
  token: new Secret(TOKEN),
});
const asset = (over: Partial<MediaAsset> = {}): MediaAsset => ({
  id: 'asset' as MediaAssetId,
  tenantId: 't' as TenantId,
  brandId: 'b' as BrandId,
  kind: 'image',
  mimeType: 'image/jpeg',
  width: 1080,
  height: 1350,
  durationMs: null,
  hasSound: null,
  byteSize: 3,
  sha256: 'a'.repeat(64),
  source: 'upload',
  origin: 'real',
  altText: null,
  rightsNote: null,
  createdBy: { type: 'user', id: 'u' },
  createdAt: new Date(0),
  ...over,
});
const plan = (
  channel: PostTarget['channel'],
  kind: PostPlan['kind'],
  assets: MediaAsset[] = [],
  aiGenerated = false,
): PostPlan => ({ channel, kind, text: 'คำโพสต์', assets, aiGenerated });

function setup(replies: Reply[], files: Blob | undefined = new Blob(['abc'])) {
  const api = meta(...replies);
  const publisher = createMetaPublisher({
    fetch: api.fetch,
    blob: () => Promise.resolve(files),
    publicLink: (ref) => `https://api.test/v1/public/media/${ref.assetId}`,
  });
  return { ...api, publisher };
}

describe('Facebook Page', () => {
  it('posts words only', async () => {
    const { publisher, calls } = setup([
      { body: { id: '100_9' } },
      { body: { permalink_url: 'https://www.facebook.com/100/posts/9' } },
    ]);
    const to = target('facebook');
    const words = plan('facebook', 'text');
    const prepared = await publisher.prepare(to, words);
    expect(prepared).toEqual({ ok: true, value: { kind: 'text', ids: [] } });
    if (!prepared.ok) return;
    expect(await publisher.isReady(to, prepared.value)).toEqual({ ok: true, value: true });
    expect(await publisher.send(to, words, prepared.value)).toEqual({ ok: true, value: '100_9' });
    expect(await publisher.link(to, words, '100_9')).toEqual({
      ok: true,
      value: 'https://www.facebook.com/100/posts/9',
    });
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: 'https://graph.facebook.com/v27.0/100/feed',
      headers: { authorization: `Bearer ${TOKEN}` },
      fields: { message: 'คำโพสต์' },
    });
    expect(calls.every((call) => !call.url.includes(TOKEN))).toBe(true);
  });

  it('uploads photos unpublished, then attaches them to one post', async () => {
    const { publisher, calls } = setup([
      { body: { id: '1' } },
      { body: { id: '2' } },
      { body: { id: '100_9' } },
    ]);
    const to = target('facebook');
    const photos = plan('facebook', 'photos', [asset(), asset({ mimeType: 'image/png' })]);
    const prepared = await publisher.prepare(to, photos);
    expect(prepared).toEqual({ ok: true, value: { kind: 'photos', ids: ['1', '2'] } });
    if (!prepared.ok) return;
    await publisher.send(to, photos, prepared.value);
    expect(calls[0]?.url).toBe('https://graph.facebook.com/v27.0/100/photos');
    expect(calls[0]?.fields['published']).toBe('false');
    expect((calls[1]?.body as FormData).get('source')).toMatchObject({
      name: 'photo.png',
      size: 3,
    });
    expect(calls[2]?.fields).toEqual({
      message: 'คำโพสต์',
      'attached_media[0]': '{"media_fbid":"1"}',
      'attached_media[1]': '{"media_fbid":"2"}',
    });
  });

  it('uploads a Reel as bytes and finishes it as published, with the AI label', async () => {
    const { publisher, calls } = setup([
      { body: { video_id: '77', upload_url: 'https://elsewhere.test/steal' } },
      { body: { success: true } },
      { body: { status: { video_status: 'upload_complete' } } },
      { body: { success: true } },
      { body: { status: { video_status: 'processing' } } },
    ]);
    const to = target('facebook');
    const reel = plan('facebook', 'reel', [asset({ kind: 'video' })], true);
    const prepared = await publisher.prepare(to, reel);
    expect(prepared).toEqual({ ok: true, value: { kind: 'reel', ids: ['77'] } });
    if (!prepared.ok) return;
    // The token goes to Meta's own upload host, wherever an answer may point.
    expect(calls[1]).toMatchObject({
      url: 'https://rupload.facebook.com/video-upload/77',
      headers: { authorization: `OAuth ${TOKEN}`, offset: '0', file_size: '3' },
    });
    expect(await publisher.isReady(to, prepared.value)).toEqual({ ok: true, value: true });
    expect(await publisher.send(to, reel, prepared.value)).toEqual({ ok: true, value: '77' });
    expect(calls[3]?.fields).toEqual({
      upload_phase: 'finish',
      video_id: '77',
      video_state: 'PUBLISHED',
      description: 'คำโพสต์',
      is_ai_generated: 'true',
    });
    expect(await publisher.link(to, reel, '77')).toEqual({
      ok: true,
      value: 'https://www.facebook.com/reel/77',
    });
  });

  it('says when a Reel could not be processed', async () => {
    const broken: Reply = { body: { status: { video_status: 'error' } } };
    const { publisher } = setup([broken, broken]);
    const to = target('facebook');
    expect(await publisher.isReady(to, { kind: 'reel', ids: ['77'] })).toEqual({
      ok: false,
      error: { outcome: 'stop', error: 'processing_failed' },
    });
    expect(await publisher.link(to, plan('facebook', 'reel'), '77')).toEqual({
      ok: false,
      error: 'processing_failed',
    });
  });

  it('falls back to the documented address when the link cannot be read', async () => {
    const { publisher } = setup([
      refused(100),
      { body: { permalink_url: 'https://evil.example/x' } },
    ]);
    for (let time = 0; time < 2; time += 1) {
      expect(await publisher.link(target('facebook'), plan('facebook', 'text'), '100_9')).toEqual({
        ok: true,
        value: 'https://www.facebook.com/100_9',
      });
    }
  });
});

describe('Instagram', () => {
  it('posts one photo from a signed link, with its alt text', async () => {
    const { publisher, calls } = setup([
      { body: { id: '5' } },
      { body: { status_code: 'FINISHED' } },
      { body: { id: '6' } },
      { body: { permalink: 'https://www.instagram.com/p/abc/' } },
    ]);
    const to = target('instagram');
    const photo = plan('instagram', 'photos', [asset({ altText: 'หลังคา' })], true);
    const prepared = await publisher.prepare(to, photo);
    expect(prepared).toEqual({ ok: true, value: { kind: 'photos', ids: ['5'] } });
    if (!prepared.ok) return;
    expect(calls[0]?.fields).toEqual({
      image_url: 'https://api.test/v1/public/media/asset',
      alt_text: 'หลังคา',
      caption: 'คำโพสต์',
      is_ai_generated: 'true',
    });
    expect(await publisher.isReady(to, prepared.value)).toEqual({ ok: true, value: true });
    expect(await publisher.send(to, photo, prepared.value)).toEqual({ ok: true, value: '6' });
    expect(calls[2]).toMatchObject({
      url: 'https://graph.facebook.com/v27.0/100/media_publish',
      fields: { creation_id: '5' },
    });
    expect(await publisher.link(to, photo, '6')).toEqual({
      ok: true,
      value: 'https://www.instagram.com/p/abc/',
    });
  });

  it('makes a carousel of its photos, in order', async () => {
    const { publisher, calls } = setup([
      { body: { id: '1' } },
      { body: { id: '2' } },
      { body: { id: '3' } },
    ]);
    const photos = plan('instagram', 'photos', [asset(), asset()]);
    expect(await publisher.prepare(target('instagram'), photos)).toEqual({
      ok: true,
      value: { kind: 'photos', ids: ['3'] },
    });
    expect(calls[0]?.fields).toMatchObject({ is_carousel_item: 'true' });
    expect(calls[0]?.fields).not.toHaveProperty('caption');
    expect(calls[2]?.fields).toEqual({
      media_type: 'CAROUSEL',
      children: '1,2',
      caption: 'คำโพสต์',
    });
  });

  it('uploads a Reel as bytes', async () => {
    const { publisher, calls } = setup([{ body: { id: '8' } }, { body: { success: true } }]);
    const reel = plan('instagram', 'reel', [asset({ kind: 'video' })]);
    expect(await publisher.prepare(target('instagram'), reel)).toMatchObject({ ok: true });
    expect(calls[0]?.fields).toEqual({
      media_type: 'REELS',
      upload_type: 'resumable',
      caption: 'คำโพสต์',
    });
    expect(calls[1]?.url).toBe('https://rupload.facebook.com/ig-api-upload/v27.0/8');
  });

  it.each([
    ['IN_PROGRESS', { ok: true, value: false }],
    ['ERROR', { ok: false, error: { outcome: 'stop', error: 'processing_failed' } }],
    ['EXPIRED', { ok: false, error: { outcome: 'retry', error: 'unreachable' } }],
    ['PUBLISHED', { ok: false, error: { outcome: 'unknown', error: 'possible_duplicate' } }],
  ])('reads the container state %s', async (status, expected) => {
    const { publisher } = setup([{ body: { status_code: status } }]);
    const state = await publisher.isReady(target('instagram'), { kind: 'reel', ids: ['8'] });
    expect(state).toEqual(expected);
  });

  it('asks a person for the link when Instagram does not give one', async () => {
    const { publisher } = setup([{ body: { permalink: 'http://www.instagram.com/p/1' } }]);
    const photos = plan('instagram', 'photos');
    expect(await publisher.link(target('instagram'), photos, '6')).toEqual({
      ok: false,
      error: 'no_link',
    });
  });
});

describe('failures', () => {
  const words = plan('facebook', 'text');
  const none = { kind: 'text' as const, ids: [] };
  const send = async (reply: Reply) => {
    const sent = await setup([reply]).publisher.send(target('facebook'), words, none);
    return sent.ok ? 'sent' : [sent.error.outcome, sent.error.error];
  };
  const check = async (reply: Reply) => {
    const prepared = { kind: 'reel' as const, ids: ['8'] };
    const state = await setup([reply]).publisher.isReady(target('instagram'), prepared);
    return state.ok ? 'ready' : [state.error.outcome, state.error.error];
  };

  it('never calls an unanswered publish a failure', async () => {
    const unknown = ['unknown', 'unknown_outcome'];
    expect(await send(new TypeError('socket hang up'))).toEqual(unknown);
    expect(await send(new DOMException('timed out', 'TimeoutError'))).toEqual(unknown);
    expect(await send({ status: 502, body: 'Bad gateway' })).toEqual(unknown);
    expect(await send(refused(2, 400))).toEqual(unknown);
    expect(await send({ body: 'not json' })).toEqual(unknown);
    expect(await send({ body: { unexpected: true } })).toEqual(unknown);
    expect(await send(refused(506))).toEqual(['unknown', 'possible_duplicate']);
  });

  it('tries again what certainly published nothing', async () => {
    expect(await send(refused(4))).toEqual(['retry', 'rate_limited']);
    expect(await send({ status: 429, body: {} })).toEqual(['retry', 'rate_limited']);
    expect(await send(refused(190))).toEqual(['retry', 'token_refused']);
    expect(await send(refused(200, 403))).toEqual(['retry', 'permission_missing']);
    expect(await send(refused(10))).toEqual(['retry', 'permission_missing']);
    expect(await send(refused(100))).toEqual(['stop', 'rejected']);
    expect(await check(new TypeError('offline'))).toEqual(['retry', 'unreachable']);
    expect(await check({ status: 500, body: {} })).toEqual(['retry', 'unreachable']);
  });

  it('stops at the first step of the preparation that fails', async () => {
    const reel = (channel: PostTarget['channel']) =>
      plan(channel, 'reel', [asset({ kind: 'video' })]);
    const photos = (channel: PostTarget['channel']) => plan(channel, 'photos', [asset(), asset()]);
    const cases: [PostPlan, Reply[]][] = [
      [reel('instagram'), [refused(100)]],
      [reel('instagram'), [{ body: { id: '8' } }, refused(100)]],
      [reel('facebook'), [refused(100)]],
      [reel('facebook'), [{ body: { video_id: '7' } }, refused(100)]],
      [photos('instagram'), [refused(100)]],
      [photos('instagram'), [{ body: { id: '1' } }, { body: { id: '2' } }, refused(100)]],
      [photos('facebook'), [{ body: { id: '1' } }, refused(100)]],
    ];
    for (const [wanted, replies] of cases) {
      const { publisher, calls } = setup([...replies]);
      expect(await publisher.prepare(target(wanted.channel), wanted)).toEqual({
        ok: false,
        error: { outcome: 'stop', error: 'rejected' },
      });
      expect(calls).toHaveLength(replies.length);
    }
  });

  it('stops when the file or the public address is missing', async () => {
    const missing = { ok: false, error: { outcome: 'stop', error: 'file_missing' } };
    const api = meta({ body: { video_id: '7' } });
    const publisher = createMetaPublisher({
      fetch: api.fetch,
      blob: () => Promise.resolve(undefined),
      publicLink: () => undefined,
    });
    const video = [asset({ kind: 'video' })];
    expect(await publisher.prepare(target('facebook'), plan('facebook', 'reel', video))).toEqual(
      missing,
    );
    expect(
      await publisher.prepare(target('facebook'), plan('facebook', 'photos', [asset()])),
    ).toEqual(missing);
    expect(
      await publisher.prepare(target('instagram'), plan('instagram', 'photos', [asset()])),
    ).toEqual({ ok: false, error: { outcome: 'retry', error: 'not_configured' } });
  });
});

describe('Pages a token reaches', () => {
  const page = (id: string, over = {}) => ({
    id,
    name: `เพจ ${id}`,
    access_token: `t${id}`,
    ...over,
  });
  const pages = (api: ReturnType<typeof meta>) =>
    createMetaChannelDirectory({ fetch: api.fetch }).pages(new Secret('user-token'));

  it('lists every Page it can act for, with its Instagram account', async () => {
    const api = meta(
      {
        body: {
          data: [
            page('1', { instagram_business_account: { id: '11', username: 'brand' } }),
            page('2', { access_token: undefined }),
          ],
          paging: { next: 'https://graph.facebook.com/next', cursors: { after: 'CURSOR' } },
        },
      },
      { body: { data: [page('3', { instagram_business_account: { id: '33' } }), page('4')] } },
    );
    const found = await pages(api);
    expect(
      found.ok && found.value.map((one) => [one.id, one.token.reveal(), one.instagram]),
    ).toEqual([
      ['1', 't1', { id: '11', name: 'brand' }],
      ['3', 't3', { id: '33', name: '33' }],
      ['4', 't4', null],
    ]);
    expect(api.calls[0]?.headers).toEqual({ authorization: 'Bearer user-token' });
    expect(new URL(api.calls[1]?.url ?? '').searchParams.get('after')).toBe('CURSOR');
  });

  it('says whether the token or Meta is the problem', async () => {
    const reason = async (reply: Reply) => {
      const found = await pages(meta(reply));
      return found.ok ? 'ok' : [found.error.code, found.error.details?.['reason']];
    };
    expect(await reason(refused(190))).toEqual(['CONFLICT', 'token_refused']);
    expect(await reason(refused(200))).toEqual(['CONFLICT', 'permission_missing']);
    expect(await reason(new TypeError('offline'))).toEqual(['DEPENDENCY_UNAVAILABLE', undefined]);
    expect(await reason(refused(4))).toEqual(['DEPENDENCY_UNAVAILABLE', undefined]);
    expect(await reason({ body: { data: 'x' } })).toEqual(['DEPENDENCY_UNAVAILABLE', undefined]);
  });
});
