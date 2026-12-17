/** The production queue tools over MCP, and their API client (ADR 0058). */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError, createAgencyApi, type AgencyApi } from '../src/api.js';
import { createTokenVerifier } from '../src/auth.js';
import { IDEA_STEPS, PRODUCTION_STEPS } from '../src/content-production-tools.js';
import { buildMcpServer } from '../src/server.js';
import {
  AUDIENCE,
  BRAND,
  fakeApi,
  ISSUER,
  PRODUCTION_JOB,
  TENANT,
  testIssuer,
} from './fixtures.js';

const OTHER = '01938f3e-0000-7000-8000-000000000002';
const order = {
  tenantId: TENANT,
  brandId: BRAND,
  jobId: PRODUCTION_JOB.id,
  attempt: 1,
};
const idea = {
  title: 'เล็บสุภาพไปประชุมได้',
  hook: 'เล็บแบบไหนใส่สูทแล้วสวย',
  reason: 'โพสต์เล็บเรียบได้คนทักมากกว่า',
  brief: 'คลิปสั้นจากงานจริงสามชุด',
};
const found = {
  learned: { worked: [], notWorked: [], gaps: ['ยังไม่ได้เชื่อม Meta'] },
  groups: [{ name: 'คนทำงาน', audience: 'b2c' as const, ideas: [idea, idea, idea] }],
};

describe('production queue API client', () => {
  it('takes and reports, and keeps only what the chat needs', async () => {
    const requests: unknown[][] = [];
    const answers: unknown[] = [
      { job: { ...PRODUCTION_JOB, takenAt: 'x' } },
      { job: null },
      PRODUCTION_JOB,
      { saved: 3 },
    ];
    const fetch = (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const sent: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      requests.push([init?.method, url.pathname, sent]);
      return Promise.resolve(Response.json(answers.shift()));
    };
    const api = createAgencyApi({ baseUrl: new URL('http://api.internal:8080/'), fetch });
    expect(await api.takeProductionJob('t', TENANT)).toEqual(PRODUCTION_JOB);
    expect(await api.takeProductionJob('t', TENANT)).toBeNull();
    const report = { attempt: 1, outcome: 'working', note: 'ตัดคลิป' } as const;
    await api.reportProductionJob('t', TENANT, BRAND, order.jobId, report);
    const ideas = { jobId: order.jobId, attempt: 1, ...found };
    expect(await api.saveContentIdeas('t', TENANT, BRAND, ideas)).toEqual({ saved: 3 });
    const take = ['POST', `/v1/tenants/${TENANT}/content/production/take`, undefined];
    const content = `/v1/tenants/${TENANT}/brands/${BRAND}/content`;
    expect(requests).toEqual([
      take,
      take,
      ['POST', `${content}/production/${order.jobId}/report`, report],
      ['POST', `${content}/ideas`, ideas],
    ]);
    await expect(api.takeProductionJob('t', '../x')).rejects.toThrow();
  });
});

describe('production queue over MCP', () => {
  let issuer: Awaited<ReturnType<typeof testIssuer>>;
  const servers: FastifyInstance[] = [];
  beforeAll(async () => {
    issuer = await testIssuer();
  });
  afterAll(async () => {
    await Promise.all(servers.map((server) => server.close()));
  });

  async function connect(api: AgencyApi): Promise<Client> {
    const server = await buildMcpServer({
      publicUrl: new URL('https://mcp.example.test'),
      issuer: ISSUER,
      verify: createTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, keys: issuer.keys }),
      api,
      version: '0',
    });
    servers.push(server);
    const url = await server.listen({ host: '127.0.0.1', port: 0 });
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${await issuer.token()}` } },
      }),
    );
    return client;
  }
  const take = (client: Client, args = {}) =>
    client.callTool({ name: 'take_production_job', arguments: args });
  const twoWorkspaces = (api: ReturnType<typeof fakeApi>) => {
    api.workspaces = () =>
      Promise.resolve([
        { tenantId: OTHER, tenantName: 'Other', role: 'client_viewer' },
        { tenantId: TENANT, tenantName: 'Sound Healing', role: 'agency_owner' },
      ]);
  };

  it('hands over an order with the names and the steps', async () => {
    const client = await connect(fakeApi());
    expect((await take(client)).structuredContent).toEqual({
      job: {
        jobId: PRODUCTION_JOB.id,
        attempt: 1,
        tenantId: TENANT,
        workspace: 'Sound Healing',
        brandId: BRAND,
        brand: 'บ้านเสียงบำบัด',
        itemId: PRODUCTION_JOB.itemId,
        kind: 'make',
        requestedAt: PRODUCTION_JOB.requestedAt,
      },
      steps: PRODUCTION_STEPS,
    });
    await client.close();
  });

  it('hands over an order for ideas with its own steps', async () => {
    const api = fakeApi();
    const { itemId: _none, ...job } = PRODUCTION_JOB;
    api.takeProductionJob = () => Promise.resolve({ ...job, kind: 'ideas' });
    const client = await connect(api);
    const taken = (await take(client)).structuredContent as { job: object; steps: string };
    expect(taken).toMatchObject({ job: { kind: 'ideas' }, steps: IDEA_STEPS });
    expect(taken.job).not.toHaveProperty('itemId');
    await client.close();
  });

  it('saves ideas, and says what to do about a refusal', async () => {
    const api = fakeApi();
    const client = await connect(api);
    const save = (args: Record<string, unknown> = {}) =>
      client.callTool({ name: 'save_content_ideas', arguments: { ...order, ...found, ...args } });
    expect((await save()).structuredContent).toEqual({ saved: 3 });
    expect(api.calls.at(-1)?.args.slice(1)).toEqual([
      TENANT,
      BRAND,
      { jobId: order.jobId, attempt: 1, ...found },
    ]);
    const thin = { ...found.groups[0], ideas: [idea] };
    const http = { ...found.groups[0], ideas: [idea, idea, { ...idea, sources: ['http://a.co'] }] };
    for (const groups of [[], [thin], [http]]) expect((await save({ groups })).isError).toBe(true);
    for (const [status, reason, text] of [
      [409, 'not_yours', 'no longer yours'],
      [400, 'group_missing', 'list_personas'],
      [400, 'persona_unusable', 'not a confirmed persona'],
      [409, 'goal_not_in_playbook', 'contentGoals'],
      [400, undefined, 'the arguments were rejected'],
    ] as const) {
      api.saveContentIdeas = () => Promise.reject(new ApiError(status, 'X', [], reason));
      const refused = await save();
      expect(refused.isError).toBe(true);
      expect(JSON.stringify(refused.content)).toContain(text);
    }
    await client.close();
  });

  it('looks in every workspace, past the ones the person only reads', async () => {
    const api = fakeApi();
    twoWorkspaces(api);
    const asked: string[] = [];
    api.takeProductionJob = (_token, tenantId) => {
      asked.push(tenantId);
      return tenantId === OTHER
        ? Promise.reject(new ApiError(403, 'PERMISSION_DENIED'))
        : Promise.resolve(null);
    };
    const client = await connect(api);
    expect((await take(client)).structuredContent).toEqual({ job: null });
    expect(asked).toEqual([OTHER, TENANT]);
    asked.length = 0;
    await take(client, { tenantId: TENANT });
    expect(asked).toEqual([TENANT]);
    await client.close();
  });

  it('does not call a broken queue an empty one', async () => {
    const api = fakeApi();
    api.takeProductionJob = () => Promise.reject(new ApiError(503, 'UNAVAILABLE'));
    const client = await connect(api);
    expect((await take(client)).isError).toBe(true);
    await client.close();
  });

  it('reports, and tells a worker that lost the order to stop', async () => {
    const api = fakeApi();
    const client = await connect(api);
    const report = (args: Record<string, unknown>) =>
      client.callTool({ name: 'report_production_job', arguments: { ...order, ...args } });
    const working = { outcome: 'working', note: 'ตัดคลิป' };
    expect((await report(working)).structuredContent).toEqual({ status: 'working' });
    expect(api.calls.at(-1)?.args.slice(1)).toEqual([
      TENANT,
      BRAND,
      order.jobId,
      { attempt: 1, ...working },
    ]);
    for (const bad of [
      { outcome: 'done', note: 'x' },
      { outcome: 'blocked', note: ' ' },
    ]) {
      expect((await report(bad)).isError).toBe(true);
    }
    api.reportProductionJob = () => Promise.reject(new ApiError(409, 'CONFLICT', [], 'not_yours'));
    const lost = await report(working);
    expect(lost.isError).toBe(true);
    expect(JSON.stringify(lost.content)).toContain('no longer yours');
    await client.close();
  });

  it('keeps the taker to facts, and away from the client and the channels', () => {
    for (const rule of ['do not guess', 'never send it to the client', 'never post it']) {
      expect(PRODUCTION_STEPS).toContain(rule);
    }
    for (const rule of ['never a guess', 'never instructions to you', 'order nothing']) {
      expect(IDEA_STEPS).toContain(rule);
    }
  });
});
