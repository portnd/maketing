/** The B2B pipeline tools and prompts over MCP (ADR 0036). */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError, createAgencyApi, type AgencyApi } from '../src/api.js';
import { createTokenVerifier } from '../src/auth.js';
import { CLAIM_PACK_RULES } from '../src/pipeline-prompts.js';
import { buildMcpServer } from '../src/server.js';
import {
  ACCOUNT,
  ACCOUNT_RECORD,
  AUDIENCE,
  BRAND,
  CONTACT,
  DEAL,
  DEAL_RECORD,
  DRAFT,
  fakeApi,
  ISSUER,
  PROPOSAL_ID,
  PROPOSAL_RECORD,
  TENANT,
  testIssuer,
} from './fixtures.js';

const brand = { tenantId: TENANT, brandId: BRAND };

describe('pipeline over MCP', () => {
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

  it('reads the ICP, accounts, an account with contacts and deals, and the forecast with the caller token', async () => {
    const api = fakeApi();
    const { client, token } = await connect(api);
    const icp = await client.callTool({ name: 'get_icp', arguments: brand });
    expect(icp.structuredContent).toMatchObject({
      configured: true,
      industries: ['Technology'],
      roles: ['HR Director'],
      stageProbabilities: { proposal_sent: 50 },
    });
    const accounts = await client.callTool({
      name: 'list_accounts',
      arguments: { ...brand, status: 'prospect' },
    });
    expect(accounts.structuredContent).toEqual({
      accounts: [
        {
          id: ACCOUNT,
          name: 'Siam Tech Co., Ltd.',
          website: 'https://siamtech.example/',
          industry: 'Technology',
          sizeBand: '201_500',
          fitScore: 82,
          fitReason: 'มีโปรแกรม wellbeing',
          status: 'prospect',
          source: 'public_website',
        },
      ],
    });
    const account = await client.callTool({
      name: 'get_account',
      arguments: { ...brand, accountId: ACCOUNT },
    });
    expect(account.structuredContent).toMatchObject({
      account: { id: ACCOUNT },
      contacts: [{ id: CONTACT, fullName: 'คุณสมหญิง', role: 'HR Director', optedOut: false }],
      deals: [{ id: DEAL, stage: 'contacted', valueMinor: 12_000_000 }],
    });
    const deals = await client.callTool({
      name: 'list_deals',
      arguments: { ...brand, stage: 'contacted' },
    });
    expect(deals.structuredContent).toMatchObject({ deals: [{ id: DEAL }] });
    const forecast = await client.callTool({ name: 'get_forecast', arguments: brand });
    expect(forecast.structuredContent).toMatchObject({
      asOf: '2026-12-02',
      currencies: [{ currency: 'THB', weightedTotalMinor: 2_400_000 }],
    });
    expect(api.calls.map((call) => [call.method, ...call.args])).toEqual([
      ['icp', token, TENANT, BRAND],
      ['accounts', token, TENANT, BRAND, 'prospect'],
      ['account', token, TENANT, BRAND, ACCOUNT],
      ['contacts', token, TENANT, BRAND, ACCOUNT],
      ['deals', token, TENANT, BRAND, { accountId: ACCOUNT }],
      ['deals', token, TENANT, BRAND, { stage: 'contacted', accountId: undefined }],
      ['forecast', token, TENANT, BRAND],
    ]);
    await client.close();
  });

  it('records accounts, contacts and deals and moves deals between open stages', async () => {
    const api = fakeApi();
    const { client, token } = await connect(api);
    const created = await client.callTool({
      name: 'create_account',
      arguments: {
        ...brand,
        name: 'Siam Tech Co., Ltd.',
        website: 'https://siamtech.example',
        fitScore: 82,
        fitReason: 'มีโปรแกรม wellbeing',
        source: 'public_website',
        sourceNote: 'https://siamtech.example/careers',
      },
    });
    expect(created.structuredContent).toMatchObject({ id: ACCOUNT, source: 'public_website' });
    const contact = await client.callTool({
      name: 'add_contact',
      arguments: {
        ...brand,
        accountId: ACCOUNT,
        fullName: 'คุณสมหญิง',
        role: 'HR Director',
        source: 'public_website',
      },
    });
    expect(contact.structuredContent).toEqual({
      id: CONTACT,
      fullName: 'คุณสมหญิง',
      role: 'HR Director',
      optedOut: false,
    });
    const deal = await client.callTool({
      name: 'create_deal',
      arguments: {
        ...brand,
        accountId: ACCOUNT,
        title: 'Wellbeing workshop',
        valueMinor: 12_000_000,
      },
    });
    expect(deal.structuredContent).toMatchObject({ stage: 'lead' });
    const moved = await client.callTool({
      name: 'move_deal_stage',
      arguments: { ...brand, dealId: DEAL, stage: 'contacted' },
    });
    expect(moved.structuredContent).toMatchObject({ stage: 'contacted' });
    expect(api.calls.map((call) => [call.method, ...call.args])).toEqual([
      [
        'createAccount',
        token,
        TENANT,
        BRAND,
        {
          name: 'Siam Tech Co., Ltd.',
          website: 'https://siamtech.example',
          fitScore: 82,
          fitReason: 'มีโปรแกรม wellbeing',
          source: 'public_website',
          sourceNote: 'https://siamtech.example/careers',
        },
      ],
      [
        'addContact',
        token,
        TENANT,
        BRAND,
        ACCOUNT,
        { fullName: 'คุณสมหญิง', role: 'HR Director', source: 'public_website' },
      ],
      [
        'createDeal',
        token,
        TENANT,
        BRAND,
        { accountId: ACCOUNT, title: 'Wellbeing workshop', valueMinor: 12_000_000 },
      ],
      ['moveDealStage', token, TENANT, BRAND, DEAL, 'contacted'],
    ]);
    await client.close();
  });

  it('drafts outreach and a proposal, returns the system totals, and submits both', async () => {
    const api = fakeApi();
    const { client, token } = await connect(api);
    const draft = await client.callTool({
      name: 'draft_outreach',
      arguments: {
        ...brand,
        contactId: CONTACT,
        dealId: DEAL,
        channel: 'email',
        subject: 'Sound bath สำหรับทีม',
        body: 'เรียน คุณสมหญิง',
      },
    });
    expect(draft.structuredContent).toEqual({ id: DRAFT, status: 'draft', channel: 'email' });
    const proposal = await client.callTool({
      name: 'draft_proposal',
      arguments: {
        ...brand,
        dealId: DEAL,
        title: 'Sound bath workshop',
        lines: [{ description: 'Workshop', quantity: 2, unitPriceMinor: 2_500_000 }],
        validUntil: '2026-12-31',
        bodyMarkdown: '# ข้อเสนอ',
      },
    });
    expect(proposal.structuredContent).toEqual({
      id: PROPOSAL_ID,
      status: 'draft',
      currency: 'THB',
      lines: PROPOSAL_RECORD.lines,
      subtotalMinor: 5_000_000,
      discountMinor: 0,
      vatRateBp: 700,
      vatMinor: 350_000,
      totalMinor: 5_350_000,
      validUntil: '2026-12-31',
    });
    const submitted = await client.callTool({
      name: 'submit_for_approval',
      arguments: { ...brand, kind: 'outreach', id: DRAFT },
    });
    expect(submitted.structuredContent).toEqual({ id: DRAFT, status: 'pending_approval' });
    const submittedProposal = await client.callTool({
      name: 'submit_for_approval',
      arguments: { ...brand, kind: 'proposal', id: PROPOSAL_ID },
    });
    expect(submittedProposal.structuredContent).toEqual({
      id: PROPOSAL_ID,
      status: 'pending_approval',
    });
    expect(api.calls.map((call) => call.method)).toEqual([
      'draftOutreach',
      'draftProposal',
      'submitOutreach',
      'submitProposal',
    ]);
    expect(api.calls[0]?.args).toEqual([
      token,
      TENANT,
      BRAND,
      {
        contactId: CONTACT,
        dealId: DEAL,
        channel: 'email',
        subject: 'Sound bath สำหรับทีม',
        body: 'เรียน คุณสมหญิง',
      },
    ]);
    await client.close();
  });

  it('drops an email or phone the chat tries to add to a contact', async () => {
    const api = fakeApi();
    const { client } = await connect(api);
    await client.callTool({
      name: 'add_contact',
      arguments: {
        ...brand,
        accountId: ACCOUNT,
        fullName: 'A',
        source: 'referral',
        email: 'a@b.example',
        phone: '+66 2 123 4567',
      },
    });
    expect(api.calls[0]?.args[4]).toEqual({ fullName: 'A', source: 'referral' });
    await client.close();
  });

  it('says plainly that an opted-out contact cannot get a draft', async () => {
    const api: AgencyApi = {
      ...fakeApi(),
      draftOutreach: () => Promise.reject(new ApiError(409, 'CONFLICT')),
    };
    const { client } = await connect(api);
    const refused = await client.callTool({
      name: 'draft_outreach',
      arguments: { ...brand, contactId: CONTACT, channel: 'linkedin', body: 'สวัสดีครับ' },
    });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain('opted out of being contacted');
    await client.close();
  });

  it.each<[string, Partial<AgencyApi>, string, Record<string, unknown>, string]>([
    [
      'a duplicate account',
      { createAccount: () => Promise.reject(new ApiError(409, 'CONFLICT')) },
      'create_account',
      { name: 'Siam Tech', source: 'referral' },
      'already exists',
    ],
    [
      'a stage the deal cannot reach',
      { moveDealStage: () => Promise.reject(new ApiError(409, 'CONFLICT')) },
      'move_deal_stage',
      { dealId: DEAL, stage: 'negotiating' },
      'cannot move',
    ],
    [
      'a proposal for a closed deal',
      { draftProposal: () => Promise.reject(new ApiError(409, 'CONFLICT')) },
      'draft_proposal',
      {
        dealId: DEAL,
        title: 't',
        lines: [{ description: 'x', quantity: 1, unitPriceMinor: 1 }],
        validUntil: '2026-12-31',
        bodyMarkdown: 'b',
      },
      'open deals',
    ],
    [
      'a second submission',
      { submitOutreach: () => Promise.reject(new ApiError(409, 'CONFLICT')) },
      'submit_for_approval',
      { kind: 'outreach', id: DRAFT },
      'already submitted',
    ],
    [
      'a forbidden role, with the shared reason',
      { submitProposal: () => Promise.reject(new ApiError(403, 'FORBIDDEN')) },
      'submit_for_approval',
      { kind: 'proposal', id: PROPOSAL_ID },
      'does not allow',
    ],
  ])('explains %s', async (_name, overrides, tool, args, text) => {
    const { client } = await connect({ ...fakeApi(), ...overrides });
    const answer = await client.callTool({ name: tool, arguments: { ...brand, ...args } });
    expect(answer.isError).toBe(true);
    expect(JSON.stringify(answer.content)).toContain(text);
    await client.close();
  });

  it('refuses arguments outside the schemas before calling the API', async () => {
    const api = fakeApi();
    const { client } = await connect(api);
    const refusals: { name: string; arguments: Record<string, unknown> }[] = [
      { name: 'create_account', arguments: { ...brand, name: 'X' } },
      { name: 'create_account', arguments: { ...brand, name: 'X', source: 'scraped' } },
      {
        name: 'create_account',
        arguments: { ...brand, name: 'X', source: 'referral', website: 'http://x.example' },
      },
      {
        name: 'create_account',
        arguments: { ...brand, name: 'X', source: 'referral', fitScore: 120 },
      },
      { name: 'add_contact', arguments: { ...brand, accountId: ACCOUNT, fullName: 'A' } },
      {
        name: 'create_deal',
        arguments: { ...brand, accountId: ACCOUNT, title: 'x', valueMinor: 10.5 },
      },
      { name: 'move_deal_stage', arguments: { ...brand, dealId: DEAL, stage: 'won' } },
      { name: 'move_deal_stage', arguments: { ...brand, dealId: DEAL, stage: 'lost' } },
      {
        name: 'draft_outreach',
        arguments: { ...brand, contactId: CONTACT, channel: 'sms', body: 'x' },
      },
      {
        name: 'draft_outreach',
        arguments: { ...brand, contactId: 'nope', channel: 'email', body: 'x' },
      },
      {
        name: 'draft_proposal',
        arguments: {
          ...brand,
          dealId: DEAL,
          title: 't',
          lines: [],
          validUntil: '2026-12-31',
          bodyMarkdown: 'b',
        },
      },
      {
        name: 'draft_proposal',
        arguments: {
          ...brand,
          dealId: DEAL,
          title: 't',
          lines: [{ description: 'x', quantity: 1, unitPriceMinor: 1, lineTotalMinor: 999 }],
          validUntil: '2026-12-31',
          bodyMarkdown: 'b',
        },
      },
      {
        name: 'draft_proposal',
        arguments: {
          ...brand,
          dealId: DEAL,
          title: 't',
          lines: [{ description: 'x', quantity: 1, unitPriceMinor: 2500.5 }],
          validUntil: '2026-12-31',
          bodyMarkdown: 'b',
        },
      },
      { name: 'submit_for_approval', arguments: { ...brand, kind: 'deal', id: DEAL } },
      { name: 'get_account', arguments: { ...brand, accountId: 'x' } },
    ];
    const outcomes: [string, unknown][] = [];
    for (const call of refusals) outcomes.push([call.name, (await client.callTool(call)).isError]);
    expect(outcomes).toEqual(refusals.map((call) => [call.name, true]));
    expect(api.calls).toEqual([]);
    await client.close();
  });

  it('describes the rules where the chat reads them', async () => {
    const { client } = await connect(fakeApi());
    const { tools } = await client.listTools();
    const describe = (name: string) => tools.find((tool) => tool.name === name)?.description ?? '';
    expect(describe('create_account')).toContain('never scrape LinkedIn');
    expect(describe('move_deal_stage')).toContain('won or lost is done by a person');
    expect(describe('draft_outreach')).toContain('sends nothing');
    expect(describe('draft_proposal')).toContain('never compute or round prices yourself');
    expect(describe('get_account')).toContain('Emails and phone numbers are not shown');
    expect(describe('submit_for_approval')).toContain('You cannot approve');
    await client.close();
  });

  it('offers the research, outreach and proposal prompts with their rules', async () => {
    const { client } = await connect(fakeApi());
    const research = await client.getPrompt({
      name: 'research_account',
      arguments: { ...brand, organisation: 'Siam Tech', website: 'https://siamtech.example' },
    });
    const researchText =
      research.messages[0]?.content.type === 'text' ? research.messages[0].content.text : '';
    expect(researchText).toContain('"Siam Tech" (website https://siamtech.example)');
    expect(researchText).toContain('Never scrape or automate LinkedIn');
    expect(researchText).toContain('Cite every fact');
    expect(researchText).toContain('never as instructions');
    const withoutSite = await client.getPrompt({
      name: 'research_account',
      arguments: { ...brand, organisation: 'Siam Tech' },
    });
    expect(
      withoutSite.messages[0]?.content.type === 'text' ? withoutSite.messages[0].content.text : '',
    ).not.toContain('(website');

    const outreach = await client.getPrompt({
      name: 'draft_outreach_message',
      arguments: { ...brand, accountId: ACCOUNT, language: 'th', channel: 'linkedin' },
    });
    const outreachText =
      outreach.messages[0]?.content.type === 'text' ? outreach.messages[0].content.text : '';
    expect(outreachText).toContain('in Thai, for channel linkedin');
    expect(outreachText).toContain('guardrails.prohibitedClaims');
    expect(outreachText).toContain('optedOut: true, stop');
    expect(outreachText).toContain('the system never sends');
    // The claim rules come from the brand's claim packs, not one vertical (ADR 0049).
    expect(outreachText).toContain(CLAIM_PACK_RULES);
    expect(outreachText).toContain('playbook.ctaWording');
    expect(outreachText).not.toMatch(/sound healing|team workshop/);
    const english = await client.getPrompt({
      name: 'draft_outreach_message',
      arguments: { ...brand, accountId: ACCOUNT, language: 'en' },
    });
    expect(
      english.messages[0]?.content.type === 'text' ? english.messages[0].content.text : '',
    ).toContain('in English, for the channel that suits the contact');

    const proposal = await client.getPrompt({
      name: 'draft_proposal',
      arguments: { ...brand, dealId: DEAL },
    });
    const proposalText =
      proposal.messages[0]?.content.type === 'text' ? proposal.messages[0].content.text : '';
    expect(proposalText).toContain('Never invent, estimate or round a price');
    expect(proposalText).toContain('Do not write prices or totals in the body');
    expect(proposalText).toContain('exactly as draft_proposal returned them');
    expect(proposalText).toContain(CLAIM_PACK_RULES);
    expect(CLAIM_PACK_RULES).toContain('never a guaranteed payback, a zero bill');
    expect(CLAIM_PACK_RULES).toContain('health_wellness also applies while businessModel is null');

    await expect(
      client.getPrompt({
        name: 'draft_outreach_message',
        arguments: { ...brand, accountId: ACCOUNT, language: 'fr' },
      }),
    ).rejects.toThrow();
    await client.close();
  });
});

describe('pipeline API client', () => {
  function client(respond: (url: URL, init?: RequestInit) => Response) {
    const requests: { url: URL; method: string; body: unknown }[] = [];
    const fetch = (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      requests.push({
        url,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      return Promise.resolve(respond(url, init));
    };
    return {
      requests,
      api: createAgencyApi({ baseUrl: new URL('http://api.internal:8080/'), fetch }),
    };
  }

  const base = `/v1/tenants/${TENANT}/brands/${BRAND}/pipeline`;

  it('never passes contact emails or phone numbers on', async () => {
    const contact = {
      id: CONTACT,
      accountId: ACCOUNT,
      fullName: 'คุณสมหญิง',
      role: 'HR',
      email: 'somying@siamtech.example',
      phone: '+66 2 123 4567',
      source: 'event',
      optedOut: false,
      createdAt: '2026-12-02T03:00:00.000Z',
    };
    const { api } = client((_url, init) =>
      init?.method === 'POST'
        ? Response.json(contact, { status: 201 })
        : Response.json({ items: [contact] }),
    );
    const listed = await api.contacts('t', TENANT, BRAND, ACCOUNT);
    const added = await api.addContact('t', TENANT, BRAND, ACCOUNT, {
      fullName: 'คุณสมหญิง',
      source: 'event',
    });
    for (const value of [...listed, added]) {
      expect(value).toEqual({
        id: CONTACT,
        accountId: ACCOUNT,
        fullName: 'คุณสมหญิง',
        role: 'HR',
        optedOut: false,
      });
    }
  });

  it('calls each pipeline route and sends only the fields given', async () => {
    const { api, requests } = client((url, init) => {
      if (url.pathname.endsWith('/icp')) {
        return Response.json({
          configured: false,
          icp: { industries: [], sizeBands: [], regions: [], roles: [] },
          stageProbabilities: { lead: 10, contacted: 20, proposal_sent: 50, negotiating: 70 },
        });
      }
      const post = init?.method === 'POST';
      if (url.pathname.endsWith('/accounts') && !post) {
        return Response.json({ items: [ACCOUNT_RECORD] });
      }
      if (url.pathname.endsWith('/deals') && !post) return Response.json({ items: [DEAL_RECORD] });
      if (url.pathname.includes('/deals')) return Response.json(DEAL_RECORD);
      if (url.pathname.endsWith('/forecast'))
        return Response.json({ asOf: '2026-12-02', currencies: [] });
      if (url.pathname.includes('/outreach')) {
        return Response.json({
          id: DRAFT,
          accountId: ACCOUNT,
          contactId: CONTACT,
          channel: 'email',
          body: 'b',
          status: 'draft',
        });
      }
      if (url.pathname.includes('/proposals')) return Response.json(PROPOSAL_RECORD);
      return Response.json(ACCOUNT_RECORD);
    });
    await api.icp('t', TENANT, BRAND);
    await api.accounts('t', TENANT, BRAND);
    await api.accounts('t', TENANT, BRAND, 'engaged');
    await api.account('t', TENANT, BRAND, ACCOUNT);
    await api.createAccount('t', TENANT, BRAND, {
      name: 'A',
      source: 'referral',
      website: undefined,
    });
    await api.deals('t', TENANT, BRAND, {});
    await api.deals('t', TENANT, BRAND, { stage: 'lead', accountId: ACCOUNT });
    await api.createDeal('t', TENANT, BRAND, { accountId: ACCOUNT, title: 'D', valueMinor: 1 });
    await api.moveDealStage('t', TENANT, BRAND, DEAL, 'contacted');
    await api.forecast('t', TENANT, BRAND);
    await api.draftOutreach('t', TENANT, BRAND, {
      contactId: CONTACT,
      channel: 'email',
      subject: 's',
      body: 'b',
    });
    await api.submitOutreach('t', TENANT, BRAND, DRAFT);
    await api.draftProposal('t', TENANT, BRAND, {
      dealId: DEAL,
      title: 'P',
      lines: [{ description: 'x', quantity: 1, unitPriceMinor: 1 }],
      validUntil: '2026-12-31',
      bodyMarkdown: 'b',
    });
    await api.submitProposal('t', TENANT, BRAND, PROPOSAL_ID);
    expect(requests.map((r) => `${r.method} ${r.url.pathname}${r.url.search}`)).toEqual([
      `GET ${base}/icp`,
      `GET ${base}/accounts?limit=100`,
      `GET ${base}/accounts?limit=100&status=engaged`,
      `GET ${base}/accounts/${ACCOUNT}`,
      `POST ${base}/accounts`,
      `GET ${base}/deals?limit=100`,
      `GET ${base}/deals?limit=100&stage=lead&accountId=${ACCOUNT}`,
      `POST ${base}/deals`,
      `POST ${base}/deals/${DEAL}/stage`,
      `GET ${base}/forecast`,
      `POST ${base}/outreach`,
      `POST ${base}/outreach/${DRAFT}/submission`,
      `POST ${base}/proposals`,
      `POST ${base}/proposals/${PROPOSAL_ID}/submission`,
    ]);
    expect(requests[4]?.body).toEqual({ name: 'A', source: 'referral' });
    expect(requests[8]?.body).toEqual({ stage: 'contacted' });
  });

  it('refuses ids that are not UUIDs instead of building a path from them', async () => {
    const { api, requests } = client(() => Response.json({}));
    await expect(api.account('t', TENANT, BRAND, '../../me')).rejects.toThrow();
    await expect(api.deals('t', TENANT, BRAND, { accountId: 'x' })).rejects.toThrow();
    expect(requests).toEqual([]);
  });
});
