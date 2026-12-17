import type { MediaLibraryService, MediaReviewService, UploadTicket } from '@agency-os/content';
import { AppError, err, ok } from '@agency-os/kernel';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createContentMediaAdapter } from '../src/adapters/content-media.js';
import { ROLES, roleGrants, type Permission } from '../src/auth/permissions.js';
import {
  ASSET_1,
  ASSET_2,
  ASSET_BYTES,
  mediaAssetDto,
  reviewState,
  TICKET,
} from './content-media-fakes.js';
import {
  ALICE,
  BRAND_ID,
  createTestApi,
  ITEM_1,
  TENANT_A,
  TENANT_B,
  type TestApi,
} from './fakes.js';

const BASE = `/v1/tenants/${TENANT_A}/brands/${BRAND_ID}/content`;
const ASSET = `${BASE}/media/${ASSET_1}`;
const SCOPE = { tenantId: TENANT_A, userId: ALICE };
const TEAM = { ...SCOPE, side: 'team' as const };
const CLIENT = { ...SCOPE, side: 'client' as const };
const SHA256 = 'ab'.repeat(32);
const LINK = 'https://export-download.canva.com/1.mp4?X-Amz-Signature=x';
const OCTETS = { 'content-type': 'application/octet-stream' };

interface RouteCase {
  readonly name: string;
  readonly method: 'GET' | 'POST' | 'PATCH' | 'PUT';
  readonly url: string;
  readonly permission: Permission;
  readonly payload?: Record<string, unknown> | Buffer;
  readonly headers?: Record<string, string>;
  readonly status?: number;
}

const ROUTES: readonly RouteCase[] = [
  { name: 'list', method: 'GET', url: `${BASE}/media`, permission: 'content.draft.read' },
  {
    name: 'upload',
    method: 'POST',
    url: `${BASE}/media/files?origin=real`,
    permission: 'content.write',
    payload: ASSET_BYTES,
    headers: OCTETS,
    status: 201,
  },
  {
    name: 'import',
    method: 'POST',
    url: `${BASE}/media/imports`,
    permission: 'content.write',
    payload: { url: LINK, origin: 'design' },
    status: 201,
  },
  { name: 'get', method: 'GET', url: ASSET, permission: 'content.read' },
  {
    name: 'describe',
    method: 'PATCH',
    url: ASSET,
    permission: 'content.write',
    payload: { altText: null },
  },
  { name: 'bytes', method: 'GET', url: `${ASSET}/content`, permission: 'content.read' },
  {
    name: 'item files',
    method: 'GET',
    url: `${BASE}/items/${ITEM_1}/media`,
    permission: 'content.read',
  },
  {
    name: 'set item files',
    method: 'PUT',
    url: `${BASE}/items/${ITEM_1}/media`,
    permission: 'content.write',
    payload: { assetIds: [ASSET_2, ASSET_1] },
  },
  {
    name: 'review state',
    method: 'GET',
    url: `${BASE}/items/${ITEM_1}/media-review`,
    permission: 'content.draft.read',
  },
  {
    name: 'ask for an upload address',
    method: 'POST',
    url: `${BASE}/media/uploads`,
    permission: 'content.write',
    payload: { sha256: SHA256, origin: 'design' },
    status: 201,
  },
  {
    name: 'download the set',
    method: 'GET',
    url: `${BASE}/items/${ITEM_1}/media/archive`,
    permission: 'content.read',
  },
  {
    name: 'record a review',
    method: 'POST',
    url: `${BASE}/items/${ITEM_1}/media-review`,
    permission: 'content.write',
    payload: { reviewer: 'person', sound: 'good', fixes: [] },
    status: 201,
  },
];

describe('a page full of pictures', () => {
  it('does not use up what a person may ask of the rest of the API', async () => {
    const limited = await createTestApi({ rateLimit: { max: 2, timeWindowMs: 60_000 } });
    try {
      limited.world.roles.set(`${ALICE}:${TENANT_A}`, 'agency_owner');
      const headers = { authorization: `Bearer ${await limited.tokenFor('idp|alice')}` };
      const get = async (url: string) =>
        (await limited.app.inject({ method: 'GET', url, headers })).statusCode;
      for (let i = 0; i < 30; i += 1) expect(await get(`${ASSET}/content`)).toBe(200);
      expect([await get(ASSET), await get(ASSET), await get(ASSET)]).toEqual([200, 200, 429]);
    } finally {
      await limited.app.close();
    }
  });
});

describe('content media routes', () => {
  let api: TestApi;
  let token: string;
  beforeAll(async () => {
    api = await createTestApi();
    token = await api.tokenFor('idp|alice');
  });
  afterAll(async () => {
    await api.app.close();
  });
  beforeEach(() => {
    api.contentMediaPort.calls.length = 0;
    api.contentMediaPort.next = undefined;
    api.world.roles.set(`${ALICE}:${TENANT_A}`, 'agency_owner');
  });

  const send = (route: Omit<RouteCase, 'name' | 'permission'>, auth = true) =>
    api.app.inject({
      method: route.method,
      url: route.url,
      headers: { ...route.headers, ...(auth && { authorization: `Bearer ${token}` }) },
      ...(route.payload !== undefined && { payload: route.payload }),
    });
  const calls = () => api.contentMediaPort.calls;

  it.each(ROUTES.flatMap((route) => ROLES.map((role) => [route.name, role, route] as const)))(
    '%s as %s follows its permission',
    async (_name, role, route) => {
      api.world.roles.set(`${ALICE}:${TENANT_A}`, role);
      const response = await send(route);
      const allowed = roleGrants(role, route.permission);
      expect(response.statusCode).toBe(allowed ? (route.status ?? 200) : 403);
      expect(calls().length > 0).toBe(allowed);
    },
  );

  it.each(ROUTES)('$name: strangers reach nothing', async (route) => {
    expect((await send(route, false)).statusCode).toBe(401);
    const other = await send({ ...route, url: route.url.replace(TENANT_A, TENANT_B) });
    expect(other.statusCode).toBe(404);
    expect(calls()).toHaveLength(0);
  });

  it('streams an upload to the library and refuses any other body', async () => {
    const url = `${BASE}/media/files?origin=real`;
    const sent = await send({ method: 'POST', url, payload: ASSET_BYTES, headers: OCTETS });
    expect(sent.json()).toEqual(mediaAssetDto());
    expect(api.contentMediaPort.uploaded).toEqual(ASSET_BYTES);
    expect(calls()[0]?.args).toEqual([SCOPE, BRAND_ID, { origin: 'real' }]);

    calls().length = 0;
    expect((await send({ method: 'POST', url, payload: { a: 1 } })).statusCode).toBe(415);
    for (const query of ['', '?origin=stock']) {
      const bad = await send({
        method: 'POST',
        url: `${BASE}/media/files${query}`,
        payload: ASSET_BYTES,
        headers: OCTETS,
      });
      expect(bad.statusCode).toBe(400);
    }
    expect(calls()).toHaveLength(0);

    await send({ method: 'POST', url });
    expect(api.contentMediaPort.uploaded).toEqual(Buffer.alloc(0));
  });

  it('imports with a description and refuses a link that is not https', async () => {
    const url = `${BASE}/media/imports`;
    const payload = { url: LINK, origin: 'ai_generated', altText: 'ทุ่งนา', rightsNote: null };
    expect((await send({ method: 'POST', url, payload })).json()).toMatchObject({
      source: 'canva',
    });
    expect(calls()[0]?.args).toEqual([SCOPE, BRAND_ID, payload]);
    const bad = { ...payload, url: 'http://export-download.canva.com/1.jpg' };
    expect((await send({ method: 'POST', url, payload: bad })).statusCode).toBe(400);
  });

  it('lists page by page', async () => {
    const first = await send({ method: 'GET', url: `${BASE}/media?limit=1` });
    const { items, nextCursor } = first.json<{ items: unknown[]; nextCursor: string }>();
    expect(items).toEqual([mediaAssetDto()]);
    await send({ method: 'GET', url: `${BASE}/media?cursor=${nextCursor}` });
    expect(calls().map((call) => call.args[2])).toEqual([
      { limit: 1, before: undefined },
      { limit: 50, before: ASSET_1 },
    ]);
    expect((await send({ method: 'GET', url: `${BASE}/media?cursor=bad!` })).statusCode).toBe(400);
  });

  it('serves the bytes, whole or in part, for this reader only', async () => {
    const whole = await send({ method: 'GET', url: `${ASSET}/content` });
    expect(whole.rawPayload).toEqual(ASSET_BYTES);
    expect(whole.headers).toMatchObject({
      'content-type': 'video/mp4',
      'content-length': '10',
      'accept-ranges': 'bytes',
      'cache-control': 'private, max-age=3600, immutable',
      'x-content-type-options': 'nosniff',
    });
    const ranged = (range: string) =>
      send({ method: 'GET', url: `${ASSET}/content`, headers: { range } });
    const part = await ranged('bytes=2-5');
    expect([part.statusCode, part.payload, part.headers['content-range']]).toEqual([
      206,
      '2345',
      'bytes 2-5/10',
    ]);
    expect(part.headers['content-length']).toBe('4');
    const beyond = await ranged('bytes=10-');
    expect([beyond.statusCode, beyond.headers['content-range']]).toEqual([416, 'bytes */10']);
  });

  it('keeps the order given and passes a refusal on with its reason', async () => {
    const url = `${BASE}/items/${ITEM_1}/media`;
    const payload = { assetIds: [ASSET_2, ASSET_1] };
    await send({ method: 'PUT', url, payload });
    expect(calls()[0]?.args).toEqual([SCOPE, BRAND_ID, ITEM_1, [ASSET_2, ASSET_1]]);

    api.contentMediaPort.next = err(
      new AppError('CONFLICT', 'no', { details: { reason: 'instagram_needs_jpeg' } }),
    );
    const refused = await send({ method: 'PUT', url, payload });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ details: { reason: 'instagram_needs_jpeg' } });
    const many = { assetIds: Array<string>(31).fill(ASSET_1) };
    expect((await send({ method: 'PUT', url, payload: many })).statusCode).toBe(400);
  });

  it('takes a scored or a plain review, never a verdict from the caller', async () => {
    const url = `${BASE}/items/${ITEM_1}/media-review`;
    const scores = { idea: 4, composition: 4, typography: 4, colour: 4, finish: 4, brand_fit: 4 };
    const agent = { reviewer: 'agent', scores, sound: 'not_heard', fixes: ['เพลงไม่ลงจังหวะ'] };
    const kept = await send({ method: 'POST', url, payload: agent });
    expect(kept.json()).toEqual(reviewState);
    expect(calls()[0]?.args).toEqual([SCOPE, BRAND_ID, ITEM_1, agent]);
    for (const payload of [
      { ...agent, passed: true },
      { ...agent, scores: undefined },
      { ...agent, scores: { ...scores, idea: 6 } },
      { reviewer: 'person', scores, sound: 'good', fixes: [] },
      { reviewer: 'person', sound: 'fine', fixes: [] },
      { reviewer: 'person', sound: 'good', fixes: Array<string>(11).fill('x') },
    ]) {
      expect((await send({ method: 'POST', url, payload })).statusCode).toBe(400);
    }
  });

  it('tells the library which side is looking, from the role alone', async () => {
    const urls = [ASSET, `${BASE}/items/${ITEM_1}/media`, `${BASE}/items/${ITEM_1}/media/archive`];
    for (const url of urls) await send({ method: 'GET', url });
    expect(calls().map((call) => call.args[0])).toEqual([TEAM, TEAM, TEAM]);
    calls().length = 0;
    api.world.roles.set(`${ALICE}:${TENANT_A}`, 'client_viewer');
    for (const url of [...urls, `${ASSET}/content`]) await send({ method: 'GET', url });
    expect(calls().map((call) => call.args[0])).toEqual(Array(5).fill(CLIENT));
  });

  it('sends an approved set as one named download', async () => {
    const response = await send({
      method: 'GET',
      url: `${BASE}/items/${ITEM_1}/media/archive`,
    });
    expect(response.rawPayload).toEqual(ASSET_BYTES);
    expect(response.headers).toMatchObject({
      'content-type': 'application/zip',
      'content-length': '10',
      'cache-control': 'private, no-store',
      'content-disposition': `attachment; filename="content.zip"; filename*=UTF-8''${encodeURIComponent('เล็บเจล')}.zip`,
    });
  });

  it('takes a file at a signed address without a session, and nothing at any other', async () => {
    const asked = { sha256: SHA256, origin: 'ai_generated' };
    const url = `${BASE}/media/uploads`;
    const given = await send({ method: 'POST', url, payload: asked });
    expect(given.json()).toMatchObject({ expiresAt: '2026-12-17T03:15:00.000Z' });
    expect(calls()[0]?.args).toEqual([SCOPE, BRAND_ID, asked]);
    for (const payload of [{ ...asked, sha256: 'AB'.repeat(32) }, { sha256: SHA256 }]) {
      expect((await send({ method: 'POST', url, payload })).statusCode).toBe(400);
    }
    const put = (ticket: string, headers = OCTETS) =>
      send(
        {
          method: 'PUT',
          url: `/v1/public/media/uploads/${ticket}`,
          payload: ASSET_BYTES,
          headers,
        },
        false,
      );
    const stored = await put(TICKET);
    expect(stored.statusCode).toBe(201);
    expect(api.contentMediaPort.uploaded).toEqual(ASSET_BYTES);
    // Who added it, the notes and the brand stay inside.
    expect(Object.keys(stored.json<object>()).sort()).toEqual([
      'durationMs',
      'height',
      'id',
      'kind',
      'use',
      'width',
    ]);
    expect((await put('B'.repeat(140))).statusCode).toBe(404);
    expect((await put('short')).statusCode).toBe(400);
    expect((await put(TICKET, { 'content-type': 'image/jpeg' })).statusCode).toBe(415);
  });

  it('hands out upload addresses only when it can sign them, and keeps the file to its ticket', async () => {
    const stored = { ...mediaAssetDto(), tenantId: TENANT_A, createdAt: new Date() };
    const addAsset = vi.fn().mockResolvedValue(ok(stored));
    const library = { addAsset } as unknown as MediaLibraryService;
    const reviews = { state: vi.fn(), record: vi.fn() };
    const file = { sha256: SHA256, origin: 'design' as const };
    const ticket = { ...SCOPE, brandId: BRAND_ID, ...file } as unknown as UploadTicket;
    const create = vi.fn(() => ({ token: TICKET, expiresAt: new Date('2026-12-17T03:15:00Z') }));
    const on = createContentMediaAdapter(library, reviews, {
      tickets: { create, open: (token) => (token === TICKET ? ticket : undefined) },
      publicUrl: new URL('https://api.example.com'),
    });
    expect(await on.createUpload(SCOPE, BRAND_ID, file)).toMatchObject({
      value: { uploadUrl: `https://api.example.com/v1/public/media/uploads/${TICKET}` },
    });
    expect(create).toHaveBeenCalledWith(ticket);
    const body = Readable.from([]);
    expect(await on.acceptUpload('other', body)).toBeUndefined();
    expect(addAsset).not.toHaveBeenCalled();
    expect(await on.acceptUpload(TICKET, body)).toMatchObject({ ok: true });
    expect(addAsset).toHaveBeenCalledWith({
      tenantId: TENANT_A,
      brandId: BRAND_ID,
      actor: { type: 'user', id: ALICE },
      description: { origin: 'design' },
      body,
      expectedSha256: SHA256,
    });
    const unsigned = createContentMediaAdapter(library, reviews);
    expect(await unsigned.createUpload(SCOPE, BRAND_ID, file)).toMatchObject({
      error: { code: 'CONFIG_INVALID' },
    });
    expect(await unsigned.acceptUpload(TICKET, body)).toBeUndefined();
  });

  it('fails closed without a media folder', async () => {
    const state = vi.fn<MediaReviewService['state']>();
    state.mockResolvedValue(ok({ status: 'not_needed', hasSound: false }));
    const off = createContentMediaAdapter(undefined, { state, record: vi.fn() });
    expect(await off.itemReview(SCOPE, BRAND_ID, ITEM_1)).toMatchObject({
      value: { status: 'not_needed' },
    });
    const results = await Promise.all([
      off.addAsset(SCOPE, BRAND_ID, { origin: 'real', body: Readable.from([]) }),
      off.importAsset(SCOPE, BRAND_ID, { origin: 'real', url: LINK }),
      off.getAsset(TEAM, BRAND_ID, ASSET_1),
      off.describeAsset(SCOPE, BRAND_ID, ASSET_1, {}),
      off.openAsset(TEAM, BRAND_ID, ASSET_1),
      off.setItemMedia(SCOPE, BRAND_ID, ITEM_1, []),
      off.openArchive(TEAM, BRAND_ID, ITEM_1),
      off.createUpload(SCOPE, BRAND_ID, { sha256: SHA256, origin: 'real' }),
    ]);
    for (const result of results) expect(!result.ok && result.error.code).toBe('CONFIG_INVALID');
    expect(await off.acceptUpload(TICKET, Readable.from([]))).toBeUndefined();
    expect(await off.listAssets(SCOPE, BRAND_ID, { limit: 1 })).toMatchObject({ ok: true });
    expect(await off.itemMedia(TEAM, BRAND_ID, ITEM_1)).toMatchObject({ ok: true, value: [] });
  });
});
