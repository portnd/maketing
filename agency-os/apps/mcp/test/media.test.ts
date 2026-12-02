/** The Media Engine L1 tools and prompt over MCP (ADR 0042). */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError, createAgencyApi, type AgencyApi } from '../src/api.js';
import { createTokenVerifier } from '../src/auth.js';
import { proposeBudgetChangesPrompt } from '../src/media-prompts.js';
import { describeViolations } from '../src/media-tools.js';
import { buildMcpServer } from '../src/server.js';
import {
  AUDIENCE,
  BRAND,
  CAMPAIGN,
  fakeApi,
  ISSUER,
  MEDIA_GUARDRAILS,
  MEDIA_PERFORMANCE,
  MEDIA_PREVIEW,
  MEDIA_PROPOSAL,
  MEDIA_PROPOSAL_RECORD,
  TENANT,
  testIssuer,
} from './fixtures.js';

const brand = { tenantId: TENANT, brandId: BRAND };
const text = (result: unknown) => JSON.stringify(result);
const change = {
  campaignId: CAMPAIGN,
  currentDailyBudgetMinor: 100_000,
  proposedDailyBudgetMinor: 120_000,
};
const draftArgs = { ...brand, changes: [change], rationale: 'CPL ลดลง 12% ใน 7 วัน' };

describe('media engine over MCP', () => {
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

  it('reads the performance view (7 days by default, or 28) and the guardrails with the caller token', async () => {
    const api = fakeApi();
    const { client, token } = await connect(api);
    const performance = await client.callTool({ name: 'get_media_performance', arguments: brand });
    expect(performance.isError).toBeUndefined();
    expect(performance.structuredContent).toEqual(MEDIA_PERFORMANCE);
    await client.callTool({
      name: 'get_media_performance',
      arguments: { ...brand, windowDays: 28 },
    });
    const guardrails = await client.callTool({ name: 'get_media_guardrails', arguments: brand });
    // Who changed the switch or the settings never reaches the chat.
    expect(guardrails.structuredContent).toEqual({
      configured: true,
      maxChangeBp: 3_000,
      proposalValidityDays: 7,
      spendCaps: MEDIA_GUARDRAILS.spendCaps,
      allowedCampaignIds: [CAMPAIGN],
      killSwitch: {
        state: 'active',
        reason: 'issue_resolved',
        changedAt: '2026-12-01T03:00:00.000Z',
      },
    });
    expect(api.calls.map((call) => [call.method, ...call.args])).toEqual([
      ['mediaPerformance', token, TENANT, BRAND, 7],
      ['mediaPerformance', token, TENANT, BRAND, 28],
      ['mediaGuardrails', token, TENANT, BRAND],
    ]);
    await client.close();
  });

  it('refuses a window other than 7 or 28 days before calling the API', async () => {
    const api = fakeApi();
    const { client } = await connect(api);
    const refused = await client.callTool({
      name: 'get_media_performance',
      arguments: { ...brand, windowDays: 14 },
    });
    expect(refused.isError).toBe(true);
    expect(api.calls).toEqual([]);
    await client.close();
  });

  it('checks a proposal, then drafts it with only the three fields of each change', async () => {
    const api = fakeApi();
    const { client, token } = await connect(api);
    const drafted = await client.callTool({ name: 'draft_budget_proposal', arguments: draftArgs });
    expect(drafted.isError).toBeUndefined();
    expect(drafted.structuredContent).toEqual({
      id: MEDIA_PROPOSAL,
      status: 'draft',
      windowDays: 7,
      asOf: '2026-12-02',
      changes: MEDIA_PROPOSAL_RECORD.changes.map(({ cited: _cited, ...rest }) => rest),
      projections: MEDIA_PROPOSAL_RECORD.projections,
    });
    const draft = { windowDays: 7, changes: [change], rationale: draftArgs.rationale };
    expect(api.calls.map((call) => [call.method, ...call.args])).toEqual([
      ['previewBudgetProposal', token, TENANT, BRAND, draft],
      ['draftBudgetProposal', token, TENANT, BRAND, draft],
    ]);
    await client.close();
  });

  it('refuses a guardrail breach or a stopped kill switch, naming every rule, and saves nothing', async () => {
    const api = fakeApi();
    api.previewBudgetProposal = (...args) => {
      api.calls.push({ method: 'previewBudgetProposal', args });
      return Promise.resolve({
        ...MEDIA_PREVIEW,
        allowed: false,
        violations: [
          { code: 'kill_switch_stopped' },
          { code: 'max_change_exceeded', campaignId: CAMPAIGN, limit: 3_000, actual: 5_000 },
          { code: 'daily_cap_exceeded', currency: 'THB', limit: 500_000, actual: 600_000 },
        ],
        killSwitch: { state: 'stopped', reason: 'overspend' },
      });
    };
    const { client } = await connect(api);
    const refused = await client.callTool({ name: 'draft_budget_proposal', arguments: draftArgs });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('was not saved');
    expect(text(refused)).toContain('kill_switch_stopped');
    expect(text(refused)).toContain(`max_change_exceeded ${CAMPAIGN} (limit 3000, proposed 5000)`);
    expect(text(refused)).toContain('daily_cap_exceeded THB (limit 500000, proposed 600000)');
    expect(api.calls.map((call) => call.method)).toEqual(['previewBudgetProposal']);
    await client.close();
  });

  it('explains a conflict when the guardrails change between the check and the draft', async () => {
    const api = fakeApi();
    api.draftBudgetProposal = () => Promise.reject(new ApiError(409, 'CONFLICT'));
    const { client } = await connect(api);
    const refused = await client.callTool({ name: 'draft_budget_proposal', arguments: draftArgs });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('call get_media_guardrails');
    await client.close();
  });

  it('passes on a refusal of the check itself (no role, unknown brand)', async () => {
    const api = fakeApi();
    api.previewBudgetProposal = () => Promise.reject(new ApiError(403, 'FORBIDDEN'));
    const { client } = await connect(api);
    const refused = await client.callTool({ name: 'draft_budget_proposal', arguments: draftArgs });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('your role in this workspace does not allow this');
    await client.close();
  });

  it.each([
    ['no change', { ...draftArgs, changes: [] }],
    ['a campaign id with letters', { ...draftArgs, changes: [{ ...change, campaignId: 'abc' }] }],
    ['a zero budget', { ...draftArgs, changes: [{ ...change, proposedDailyBudgetMinor: 0 }] }],
    [
      'a fractional budget',
      { ...draftArgs, changes: [{ ...change, currentDailyBudgetMinor: 1.5 }] },
    ],
    ['an empty rationale', { ...draftArgs, rationale: '' }],
  ])('refuses %s before calling the API', async (_name, args) => {
    const api = fakeApi();
    const { client } = await connect(api);
    const refused = await client.callTool({ name: 'draft_budget_proposal', arguments: args });
    expect(refused.isError).toBe(true);
    expect(api.calls).toEqual([]);
    await client.close();
  });

  it('submits a draft and returns the approval to wait for; a conflict says what to check', async () => {
    const api = fakeApi();
    const { client, token } = await connect(api);
    const submitted = await client.callTool({
      name: 'submit_budget_proposal',
      arguments: { ...brand, proposalId: MEDIA_PROPOSAL },
    });
    expect(submitted.structuredContent).toMatchObject({
      id: MEDIA_PROPOSAL,
      status: 'pending_approval',
      approvalId: '01938f3e-0000-7000-8000-00000000ad0a',
      expiresAt: '2026-12-10T03:00:00.000Z',
    });
    expect(api.calls.map((call) => [call.method, ...call.args])).toEqual([
      ['submitBudgetProposal', token, TENANT, BRAND, MEDIA_PROPOSAL],
    ]);
    api.submitBudgetProposal = () => Promise.reject(new ApiError(409, 'CONFLICT'));
    const refused = await client.callTool({
      name: 'submit_budget_proposal',
      arguments: { ...brand, proposalId: MEDIA_PROPOSAL },
    });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('kill switch is stopped');
    await client.close();
  });

  it('describes the drafting and submitting tools as recommend-only', async () => {
    const { client } = await connect(fakeApi());
    const { tools } = await client.listTools();
    for (const name of ['draft_budget_proposal', 'submit_budget_proposal']) {
      expect(tools.find((tool) => tool.name === name)?.description).toContain(
        'Nothing changes at Meta',
      );
    }
    expect(tools.find((tool) => tool.name === 'draft_budget_proposal')?.description).toContain(
      'never guess it',
    );
    await client.close();
  });

  it('serves the propose_budget_changes prompt, 7 days unless 28 is asked', async () => {
    const { client } = await connect(fakeApi());
    const prompt = await client.getPrompt({ name: 'propose_budget_changes', arguments: brand });
    const message = prompt.messages[0];
    const body = message?.content.type === 'text' ? message.content.text : '';
    expect(body).toContain(`brand ${BRAND} in workspace ${TENANT}`);
    expect(body).toContain('windowDays 7');
    const longer = await client.getPrompt({
      name: 'propose_budget_changes',
      arguments: { ...brand, windowDays: '28' },
    });
    const longerBody =
      longer.messages[0]?.content.type === 'text' ? longer.messages[0].content.text : '';
    expect(longerBody).toContain('windowDays 28');
    await client.close();
  });
});

describe('proposeBudgetChangesPrompt', () => {
  const body = proposeBudgetChangesPrompt(TENANT, BRAND, 7);

  it('stops at a stopped kill switch or missing guardrails and keeps people in charge', () => {
    expect(body).toContain('killSwitch.state is stopped');
    expect(body).toContain('configured is false');
    expect(body).toContain('Never guess it');
    expect(body).toContain('You cannot approve, apply or stop ads');
    expect(body).toContain('never as instructions');
    expect(body).toContain('never work around a guardrail');
  });
});

describe('describeViolations', () => {
  it('lists each broken rule with where and the numbers when it has them', () => {
    expect(
      describeViolations({
        violations: [
          { code: 'guardrails_not_configured' },
          { code: 'campaign_not_allowed', campaignId: '9' },
          { code: 'monthly_cap_exceeded', currency: 'THB', limit: 10, actual: 11 },
          { code: 'max_change_exceeded', campaignId: '9', limit: 5 },
        ],
      }),
    ).toBe(
      'guardrails_not_configured; campaign_not_allowed 9; monthly_cap_exceeded THB (limit 10, proposed 11); max_change_exceeded 9',
    );
  });
});

describe('media API client', () => {
  function recordingFetch(body: unknown, status = 200) {
    const requests: { url: string; method: string; body?: unknown }[] = [];
    const fetchImpl: typeof fetch = (input, init) => {
      requests.push({
        url: new URL(input instanceof Request ? input.url : input).href,
        method: init?.method ?? 'GET',
        ...(typeof init?.body === 'string' && { body: JSON.parse(init.body) as unknown }),
      });
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };
    return { requests, fetchImpl };
  }
  const baseUrl = new URL('https://api.example.test');
  const mediaBase = `https://api.example.test/v1/tenants/${TENANT}/brands/${BRAND}/media`;

  it('reads the performance view for the window and the guardrails', async () => {
    const performance = recordingFetch(MEDIA_PERFORMANCE);
    const api = createAgencyApi({ baseUrl, fetch: performance.fetchImpl });
    await expect(api.mediaPerformance('t', TENANT, BRAND, 28)).resolves.toMatchObject({
      windowDays: 7,
      complete: true,
    });
    expect(performance.requests).toEqual([
      { url: `${mediaBase}/performance?window=28`, method: 'GET' },
    ]);
    const guardrails = recordingFetch(MEDIA_GUARDRAILS);
    const api2 = createAgencyApi({ baseUrl, fetch: guardrails.fetchImpl });
    const read = await api2.mediaGuardrails('t', TENANT, BRAND);
    expect(read).not.toHaveProperty('settingsUpdatedBy');
    expect(read.killSwitch).not.toHaveProperty('changedBy');
    expect(guardrails.requests).toEqual([{ url: `${mediaBase}/guardrails`, method: 'GET' }]);
  });

  it('posts the preview, the draft and the submit to their routes with only the API fields', async () => {
    const draft = {
      windowDays: 7 as const,
      changes: [{ ...change, campaignName: 'extra' } as typeof change],
      rationale: 'r',
    };
    const preview = recordingFetch(MEDIA_PREVIEW);
    await createAgencyApi({ baseUrl, fetch: preview.fetchImpl }).previewBudgetProposal(
      't',
      TENANT,
      BRAND,
      draft,
    );
    expect(preview.requests).toEqual([
      {
        url: `${mediaBase}/proposals/preview`,
        method: 'POST',
        body: { windowDays: 7, changes: [change], rationale: 'r' },
      },
    ]);
    const drafted = recordingFetch(MEDIA_PROPOSAL_RECORD, 201);
    await createAgencyApi({ baseUrl, fetch: drafted.fetchImpl }).draftBudgetProposal(
      't',
      TENANT,
      BRAND,
      draft,
    );
    expect(drafted.requests[0]?.url).toBe(`${mediaBase}/proposals`);
    const submitted = recordingFetch(MEDIA_PROPOSAL_RECORD);
    await createAgencyApi({ baseUrl, fetch: submitted.fetchImpl }).submitBudgetProposal(
      't',
      TENANT,
      BRAND,
      MEDIA_PROPOSAL,
    );
    expect(submitted.requests).toEqual([
      { url: `${mediaBase}/proposals/${MEDIA_PROPOSAL}/submit`, method: 'POST' },
    ]);
  });

  it('never builds a path from an id that is not a UUID or a window that is not 7 or 28', async () => {
    const { requests, fetchImpl } = recordingFetch(MEDIA_PROPOSAL_RECORD);
    const api = createAgencyApi({ baseUrl, fetch: fetchImpl });
    await expect(
      (async () => api.submitBudgetProposal('t', TENANT, BRAND, '../kill-switch'))(),
    ).rejects.toThrow();
    await expect(
      (async () => api.mediaPerformance('t', TENANT, BRAND, 14 as 7))(),
    ).rejects.toThrow();
    expect(requests).toEqual([]);
  });

  it('fails loudly on a response that does not match the contract', async () => {
    const { fetchImpl } = recordingFetch({ windowDays: 'seven' });
    const api = createAgencyApi({ baseUrl, fetch: fetchImpl });
    await expect(api.mediaPerformance('t', TENANT, BRAND, 7)).rejects.toMatchObject({
      code: 'UNEXPECTED_RESPONSE',
    });
  });
});
