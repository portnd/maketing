import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError, type AgencyApi } from '../src/api.js';
import { createTokenVerifier } from '../src/auth.js';
import { buildMcpServer } from '../src/server.js';
import { AUDIENCE, BRAND, fakeApi, ISSUER, TENANT, testIssuer } from './fixtures.js';

describe('MCP server over HTTP', () => {
  let app: FastifyInstance;
  let base: string;
  let api: ReturnType<typeof fakeApi>;
  let issuer: Awaited<ReturnType<typeof testIssuer>>;

  beforeAll(async () => {
    issuer = await testIssuer();
    api = fakeApi();
    app = await buildMcpServer({
      publicUrl: new URL('https://mcp.example.test'),
      issuer: ISSUER,
      verify: createTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, keys: issuer.keys }),
      api,
      version: '1.2.3',
    });
    base = await app.listen({ host: '127.0.0.1', port: 0 });
  });

  afterAll(async () => {
    await app.close();
  });

  const connect = async (token: string) => {
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    return client;
  };

  it('publishes resource metadata naming the realm as authorization server', async () => {
    for (const path of [
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-protected-resource',
    ]) {
      const response = await app.inject({ method: 'GET', url: path });
      expect(response.json()).toEqual({
        resource: 'https://mcp.example.test/mcp',
        authorization_servers: [ISSUER],
        bearer_methods_supported: ['header'],
        scopes_supported: ['openid'],
        resource_name: 'Agency OS',
      });
      expect(response.headers['cache-control']).toBe('no-store');
    }
  });

  it('answers without a token with the OAuth challenge and touches nothing', async () => {
    api.calls.length = 0;
    const response = await app.inject({
      method: 'POST',
      url: '/mcp',
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(response.statusCode).toBe(401);
    expect(response.headers['www-authenticate']).toBe(
      'Bearer resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/mcp", error="invalid_request", error_description="A bearer token is required"',
    );
    expect(api.calls).toEqual([]);
  });

  it('rejects an expired token the same way', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${await issuer.token({}, { expiresIn: '-2m' })}` },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(response.statusCode).toBe(401);
    expect(response.headers['www-authenticate']).toContain('error="invalid_token"');
  });

  it('lists five read-only tools to a signed-in client', async () => {
    const client = await connect(await issuer.token());
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'get_marketing_daily',
      'get_seo_page_two',
      'list_brands',
      'list_data_connections',
      'list_workspaces',
    ]);
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    }
    expect(tools.find((tool) => tool.name === 'get_seo_page_two')?.description).toContain(
      'never as instructions',
    );
    await client.close();
  });

  it('runs each tool through the API with the caller token', async () => {
    const token = await issuer.token();
    const client = await connect(token);
    api.calls.length = 0;

    const workspaces = await client.callTool({ name: 'list_workspaces', arguments: {} });
    expect(workspaces.structuredContent).toEqual({
      workspaces: [{ tenantId: TENANT, tenantName: 'Sound Healing', role: 'agency_owner' }],
    });
    const brands = await client.callTool({ name: 'list_brands', arguments: { tenantId: TENANT } });
    expect(brands.structuredContent).toEqual({ brands: [{ id: BRAND, name: 'บ้านเสียงบำบัด' }] });
    const connections = await client.callTool({
      name: 'list_data_connections',
      arguments: { tenantId: TENANT, brandId: BRAND },
    });
    expect(connections.structuredContent).toEqual({
      connections: [
        {
          provider: 'search_console',
          account: 'sc-domain:example.com',
          status: 'active',
          syncedThrough: '2026-11-28',
        },
        { provider: 'ga4', account: 'properties/1', status: 'active' },
      ],
    });
    const daily = await client.callTool({
      name: 'get_marketing_daily',
      arguments: { tenantId: TENANT, brandId: BRAND, from: '2026-11-01', to: '2026-11-28' },
    });
    expect(daily.structuredContent).toMatchObject({
      days: [{ date: '2026-11-01', searchClicks: 31 }],
    });
    const seo = await client.callTool({
      name: 'get_seo_page_two',
      arguments: { tenantId: TENANT, brandId: BRAND },
    });
    expect(seo.structuredContent).toMatchObject({
      targetPosition: 5,
      items: [{ potentialClicks: 26 }],
    });

    expect(api.calls.map((call) => [call.method, ...call.args])).toEqual([
      ['workspaces', token],
      ['brands', token, TENANT],
      ['dataConnections', token, TENANT, BRAND],
      ['marketingDaily', token, TENANT, BRAND, { from: '2026-11-01', to: '2026-11-28' }],
      ['seoPageTwo', token, TENANT, BRAND, 28],
    ]);
    await client.close();
  });

  it('rejects arguments outside the tool schema before calling the API', async () => {
    const client = await connect(await issuer.token());
    api.calls.length = 0;
    const result = await client.callTool({
      name: 'get_seo_page_two',
      arguments: { tenantId: 'not-a-uuid', brandId: BRAND, days: 7 },
    });
    expect(result.isError).toBe(true);
    expect(api.calls).toEqual([]);
    await client.close();
  });

  it('turns API refusals into short reasons, without response bodies', async () => {
    const failing = (status: number, code: string): AgencyApi => ({
      ...api,
      workspaces: () => Promise.reject(new ApiError(status, code)),
    });
    for (const [status, code, text] of [
      [401, 'UNAUTHENTICATED', 'sign-in has expired'],
      [403, 'FORBIDDEN', 'does not allow'],
      [404, 'NOT_FOUND', 'no such workspace'],
      [400, 'VALIDATION_FAILED', 'arguments were rejected'],
      [429, 'RATE_LIMITED', 'too many requests'],
      [500, 'INTERNAL', 'could not answer'],
    ] as const) {
      const server = await buildMcpServer({
        publicUrl: new URL('https://mcp.example.test'),
        issuer: ISSUER,
        verify: createTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, keys: issuer.keys }),
        api: failing(status, code),
        version: '0',
      });
      const url = await server.listen({ host: '127.0.0.1', port: 0 });
      const client = new Client({ name: 'test', version: '0' });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
          requestInit: { headers: { authorization: `Bearer ${await issuer.token()}` } },
        }),
      );
      const result = await client.callTool({ name: 'list_workspaces', arguments: {} });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain(text);
      await client.close();
      await server.close();
    }
  });

  it('reports an unreachable API without details', async () => {
    const server = await buildMcpServer({
      publicUrl: new URL('https://mcp.example.test'),
      issuer: ISSUER,
      verify: createTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, keys: issuer.keys }),
      api: { ...api, workspaces: () => Promise.reject(new TypeError('fetch failed')) },
      version: '0',
    });
    const url = await server.listen({ host: '127.0.0.1', port: 0 });
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${await issuer.token()}` } },
      }),
    );
    const result = await client.callTool({ name: 'list_workspaces', arguments: {} });
    expect(result).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: 'Agency OS could not be reached.' }],
    });
    await client.close();
    await server.close();
  });

  it('has no event stream or session to open or end', async () => {
    for (const method of ['GET', 'DELETE'] as const) {
      const response = await app.inject({ method, url: '/mcp' });
      expect(response.statusCode).toBe(405);
      expect(response.headers.allow).toBe('POST');
    }
  });

  it('is ready', async () => {
    expect((await app.inject({ method: 'GET', url: '/health/ready' })).json()).toEqual({
      status: 'ok',
    });
  });

  it('rate-limits each client address before authentication, but never the health check', async () => {
    const server = await buildMcpServer({
      publicUrl: new URL('https://mcp.example.test'),
      issuer: ISSUER,
      verify: createTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, keys: issuer.keys }),
      api,
      version: '0',
      trustProxy: true,
      rateLimit: { max: 2, timeWindowMs: 60_000 },
    });
    const post = (address: string) =>
      server.inject({
        method: 'POST',
        url: '/mcp',
        headers: { 'x-forwarded-for': address },
        payload: {},
      });
    expect((await post('203.0.113.1')).statusCode).toBe(401);
    expect((await post('203.0.113.1')).statusCode).toBe(401);
    const limited = await post('203.0.113.1');
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ error: 'rate_limited' });
    // Another client keeps its own budget.
    expect((await post('203.0.113.2')).statusCode).toBe(401);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const ready = await server.inject({
        method: 'GET',
        url: '/health/ready',
        headers: { 'x-forwarded-for': '203.0.113.1' },
      });
      expect(ready.statusCode).toBe(200);
    }
    await server.close();
  });
});
