/** The media library tools and prompt over MCP, and their API client (ADR 0053). */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError, createAgencyApi, type AgencyApi } from '../src/api.js';
import { createTokenVerifier } from '../src/auth.js';
import { IMPORT_TIMEOUT_MS } from '../src/content-media-api.js';
import {
  MEDIA_RULES,
  produceMediaPrompt,
  reviewMediaPrompt,
} from '../src/content-media-prompts.js';
import {
  ART_DIRECTION,
  FILM_DIRECTION,
  MUSIC_DIRECTION,
  REVIEW_SCALE,
} from '../src/media-taste.js';
import { buildMcpServer } from '../src/server.js';
import {
  AUDIENCE,
  BRAND,
  fakeApi,
  ISSUER,
  MEDIA_FILE,
  MEDIA_REVIEW,
  MEDIA_UPLOAD,
  TENANT,
  testIssuer,
} from './fixtures.js';

const brand = { tenantId: TENANT, brandId: BRAND };
const ITEM = '01a1d72a-79bf-7cd3-9c4b-3b9c5d1ea0f2';
const SCORES = { idea: 4, composition: 4, typography: 4, colour: 4, finish: 3, brand_fit: 4 };
const SHA256 = 'ab'.repeat(32);
const LINK = 'https://export-download.canva.com/1.jpg?X-Amz-Signature=x';

describe('media library API client', () => {
  function client(body: unknown) {
    const requests: unknown[][] = [];
    const fetch = (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const sent: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      requests.push([init?.method, `${url.pathname}${url.search}`, sent]);
      return Promise.resolve(Response.json(body));
    };
    return {
      requests,
      api: createAgencyApi({ baseUrl: new URL('http://api.internal:8080/'), fetch }),
    };
  }
  const base = `/v1/tenants/${TENANT}/brands/${BRAND}/content`;

  it('calls each endpoint with only the fields given', async () => {
    const lists = client({
      items: [{ ...MEDIA_FILE, rightsNote: 'คุณเอ อนุญาต', createdBy: { type: 'user', id: 'u' } }],
    });
    // The rights note may name a person: it never reaches the chat.
    expect(await lists.api.contentMedia('t', TENANT, BRAND, { limit: 20 })).toEqual([MEDIA_FILE]);
    await lists.api.contentMedia('t', TENANT, BRAND, { itemId: ITEM, limit: 20 });
    await lists.api.setItemMedia('t', TENANT, BRAND, ITEM, [MEDIA_FILE.id]);
    expect(lists.requests).toEqual([
      ['GET', `${base}/media?limit=20`, undefined],
      ['GET', `${base}/items/${ITEM}/media`, undefined],
      ['PUT', `${base}/items/${ITEM}/media`, { assetIds: [MEDIA_FILE.id] }],
    ]);

    const one = client(MEDIA_FILE);
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    await one.api.importContentMedia('t', TENANT, BRAND, {
      url: LINK,
      origin: 'design',
      altText: undefined,
    });
    expect(timeout).toHaveBeenLastCalledWith(IMPORT_TIMEOUT_MS);
    await one.api.describeContentMedia('t', TENANT, BRAND, MEDIA_FILE.id, { altText: null });
    expect(timeout).toHaveBeenLastCalledWith(15_000);
    expect(one.requests).toEqual([
      ['POST', `${base}/media/imports`, { url: LINK, origin: 'design' }],
      ['PATCH', `${base}/media/${MEDIA_FILE.id}`, { altText: null }],
    ]);
  });

  it('asks for an address that takes one file', async () => {
    const { api, requests } = client({ ...MEDIA_UPLOAD, extra: 'dropped' });
    const file = { sha256: SHA256, origin: 'real' } as const;
    expect(await api.createMediaUpload('t', TENANT, BRAND, file)).toEqual(MEDIA_UPLOAD);
    expect(requests).toEqual([['POST', `${base}/media/uploads`, file]]);
  });

  it('reads and records a review, always as the agent', async () => {
    const { api, requests } = client({ ...MEDIA_REVIEW, extra: 'dropped' });
    expect(await api.mediaReview('t', TENANT, BRAND, ITEM)).toEqual(MEDIA_REVIEW);
    const fields = { scores: SCORES, sound: 'not_heard', fixes: ['ตัดท้าย'] } as const;
    await api.recordMediaReview('t', TENANT, BRAND, ITEM, { ...fields, note: undefined });
    const path = `${base}/items/${ITEM}/media-review`;
    expect(requests).toEqual([
      ['GET', path, undefined],
      ['POST', path, { reviewer: 'agent', ...fields }],
    ]);
  });

  it('never builds a path or a list from an id that is not a UUID', async () => {
    const { api, requests } = client({ items: [] });
    await expect(
      api.contentMedia('t', TENANT, BRAND, { itemId: '../x', limit: 1 }),
    ).rejects.toThrow();
    await expect(api.setItemMedia('t', TENANT, BRAND, ITEM, ['x'])).rejects.toThrow();
    expect(requests).toEqual([]);
  });
});

describe('media library over MCP', () => {
  let issuer: Awaited<ReturnType<typeof testIssuer>>;
  const servers: FastifyInstance[] = [];
  beforeAll(async () => {
    issuer = await testIssuer();
  });
  afterAll(async () => {
    await Promise.all(servers.map((server) => server.close()));
  });

  async function connect(api: AgencyApi): Promise<{ client: Client; token: string }> {
    const server = await buildMcpServer({
      publicUrl: new URL('https://mcp.example.test'),
      issuer: ISSUER,
      verify: createTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, keys: issuer.keys }),
      api,
      version: '0',
    });
    servers.push(server);
    const url = await server.listen({ host: '127.0.0.1', port: 0 });
    const token = await issuer.token();
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    return { client, token };
  }

  it('lists, imports, describes and attaches with the caller token', async () => {
    const api = fakeApi();
    const { client, token } = await connect(api);
    const call = async (name: string, args: Record<string, unknown>) =>
      (await client.callTool({ name, arguments: { ...brand, ...args } })).structuredContent;
    expect(await call('list_content_media', {})).toEqual({ files: [MEDIA_FILE] });
    await call('list_content_media', { itemId: ITEM, limit: 5 });
    expect(
      await call('import_content_media', { url: LINK, origin: 'design', altText: 'ราคา' }),
    ).toEqual(MEDIA_FILE);
    expect(await call('create_media_upload', { sha256: SHA256, origin: 'real' })).toEqual(
      MEDIA_UPLOAD,
    );
    await call('describe_content_media', { assetId: MEDIA_FILE.id, altText: null });
    expect(
      await call('set_content_item_media', { itemId: ITEM, assetIds: [MEDIA_FILE.id] }),
    ).toEqual({ files: [MEDIA_FILE] });
    expect(api.calls.map((entry) => [entry.method, ...entry.args.slice(3)])).toEqual([
      ['contentMedia', { itemId: undefined, limit: 50 }],
      ['contentMedia', { itemId: ITEM, limit: 5 }],
      ['importContentMedia', { url: LINK, origin: 'design', altText: 'ราคา' }],
      ['createMediaUpload', { sha256: SHA256, origin: 'real' }],
      ['describeContentMedia', MEDIA_FILE.id, { altText: null }],
      ['setItemMedia', ITEM, [MEDIA_FILE.id]],
    ]);
    expect(api.calls.every((entry) => entry.args[0] === token)).toBe(true);
    await client.close();
  });

  it('records a review with its scores and never a verdict of its own', async () => {
    const api = fakeApi();
    const { client } = await connect(api);
    const call = async (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: { ...brand, itemId: ITEM, ...args } });
    const review = { scores: SCORES, sound: 'not_heard', fixes: ['เปลี่ยนเพลง'], note: 'จังหวะแกว่ง' };
    expect((await call('get_media_review', {})).structuredContent).toEqual(MEDIA_REVIEW);
    expect((await call('record_media_review', review)).structuredContent).toEqual(MEDIA_REVIEW);
    expect(api.calls.map((entry) => [entry.method, ...entry.args.slice(3)])).toEqual([
      ['mediaReview', ITEM],
      ['recordMediaReview', ITEM, review],
    ]);
    for (const bad of [
      { ...review, scores: { ...SCORES, idea: 6 } },
      { ...review, scores: { idea: 4 } },
      { ...review, sound: 'lovely' },
      { ...review, fixes: undefined },
    ]) {
      expect((await call('record_media_review', bad)).isError).toBe(true);
    }
    expect(api.calls).toHaveLength(2);
    await client.close();
  });

  it.each([
    ['import_content_media', { url: 'https://example.com/1.jpg', origin: 'design' }],
    ['import_content_media', { url: LINK, origin: 'stock' }],
    ['import_content_media', { url: LINK }],
    ['set_content_item_media', { itemId: ITEM, assetIds: Array(31).fill(MEDIA_FILE.id) }],
    ['create_media_upload', { sha256: SHA256.toUpperCase(), origin: 'real' }],
    ['create_media_upload', { sha256: SHA256 }],
    ['describe_content_media', { assetId: 'x' }],
  ])('refuses bad %s arguments before calling the API', async (name, args) => {
    const api = fakeApi();
    const { client } = await connect(api);
    const refused = await client.callTool({ name, arguments: { ...brand, ...args } });
    expect(refused.isError).toBe(true);
    expect(api.calls).toEqual([]);
    await client.close();
  });

  it('says what to do about each refusal', async () => {
    let reason: string | undefined;
    const refuse = () => Promise.reject(new ApiError(409, 'CONFLICT', [], reason));
    const { client } = await connect({
      ...fakeApi(),
      setItemMedia: refuse,
      importContentMedia: refuse,
      submitContent: refuse,
      recordMediaReview: refuse,
    });
    const said = async (name: string, args: Record<string, unknown>) =>
      JSON.stringify((await client.callTool({ name, arguments: { ...brand, ...args } })).content);
    const attach = { itemId: ITEM, assetIds: [MEDIA_FILE.id] };
    expect(await said('set_content_item_media', attach)).toContain('in review, approved');
    const review = { itemId: ITEM, scores: SCORES, sound: 'none', fixes: [] };
    expect(await said('record_media_review', review)).toContain('keeps the review it has');
    expect(await said('submit_content_for_review', { itemId: ITEM })).toContain('read it again');
    reason = 'media_not_reviewed';
    expect(await said('submit_content_for_review', { itemId: ITEM })).toContain('review_media');
    reason = 'media_needs_work';
    expect(await said('submit_content_for_review', { itemId: ITEM })).toContain('get_media_review');
    reason = 'plan_missing';
    expect(await said('submit_content_for_review', { itemId: ITEM })).toContain(
      'save_production_plan first',
    );
    reason = 'set_needs_files';
    expect(await said('submit_content_for_review', { itemId: ITEM })).toContain(
      'set_content_item_media first',
    );
    reason = 'at_most_three_clips';
    expect(await said('set_content_item_media', attach)).toContain('at most 3 clips');
    reason = 'no_media';
    expect(await said('record_media_review', review)).toContain('no files yet');
    reason = 'instagram_needs_jpeg';
    expect(await said('set_content_item_media', attach)).toContain('export the design again');
    const fetched = { url: LINK, origin: 'design' };
    reason = 'storage_quota_reached';
    expect(await said('import_content_media', fetched)).toContain('all its media storage');
    reason = undefined;
    expect(await said('import_content_media', fetched)).toContain('read it again');
    await client.close();
  });

  it('offers a production prompt that puts real footage first and bans invented people', async () => {
    const { client } = await connect(fakeApi());
    const prompt = await client.getPrompt({
      name: 'produce_media',
      arguments: { ...brand, itemId: ITEM },
    });
    const content = prompt.messages[0]?.content;
    const text = content?.type === 'text' ? content.text : '';
    expect(text).toBe(produceMediaPrompt(TENANT, BRAND, ITEM));
    expect(text).toContain(MEDIA_RULES);
    expect(text).toContain('Never an invented customer');
    for (const tool of [
      'import_content_media',
      'create_media_upload',
      'set_content_item_media',
      'list_content_media',
      'media_set',
    ]) {
      expect(text).toContain(tool);
    }
    expect(produceMediaPrompt(TENANT, BRAND)).toContain('a post the user picks');
    // The maker works to the same taste the reviewer judges by, and never judges itself.
    for (const standard of [ART_DIRECTION, FILM_DIRECTION, MUSIC_DIRECTION])
      expect(text).toContain(standard);
    expect(text).toContain('Never review your own work');
    await client.close();
  });

  it('offers a reviewer who did not make the work and does not pretend to hear', async () => {
    const { client } = await connect(fakeApi());
    const prompt = await client.getPrompt({
      name: 'review_media',
      arguments: { ...brand, itemId: ITEM },
    });
    const content = prompt.messages[0]?.content;
    const text = content?.type === 'text' ? content.text : '';
    expect(text).toBe(reviewMediaPrompt(TENANT, BRAND, ITEM));
    for (const part of [
      ART_DIRECTION,
      FILM_DIRECTION,
      MUSIC_DIRECTION,
      REVIEW_SCALE,
      MEDIA_RULES,
    ]) {
      expect(text).toContain(part);
    }
    expect(text).toContain('You did not make them');
    expect(text).toContain('you cannot hear');
    expect(text).toContain('record_media_review');
    await client.close();
  });
});
