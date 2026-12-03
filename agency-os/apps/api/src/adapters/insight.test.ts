import type { AudienceDataStore, GrowthDataStore } from '@agency-os/analytics';
import type { BookingService, CatalogueService } from '@agency-os/booking';
import type { ContentInsights } from '@agency-os/content';
import type {
  BrandId,
  Evidence,
  EvidenceId,
  FindingId,
  FindingView,
  InsightReadModels,
  InsightService,
  OwnedAudience,
  PersonaId,
  PersonaView,
} from '@agency-os/insight';
import { AppError, err, ok, type TenantId, type UserId } from '@agency-os/kernel';
import { describe, expect, it, vi } from 'vitest';
import {
  createInsightAdapter,
  createOwnedAudienceSource,
  createPersonaCheck,
  createPersonaLeadSource,
  MAX_BOOKING_PAGES,
  toEvidenceDto,
  toFindingDto,
  toOwnedAudienceDto,
  toPersonaDto,
  toPersonaLeadsDto,
} from './insight.js';

const TENANT = '01938f3e-0000-7000-8000-000000000001' as TenantId;
const BRAND = '01938f3e-0000-7000-8000-000000000003' as BrandId;
const MEMBER = '01938f3e-0000-7000-8000-0000000000a1' as UserId;
const SCOPE = { tenantId: TENANT, userId: MEMBER };
const REF = { tenantId: TENANT, brandId: BRAND };
const AT = new Date('2026-12-02T03:00:00.000Z');

const evidence: Evidence = {
  id: '01938f3e-0000-7000-8000-0000000000e1' as EvidenceId,
  tenantId: TENANT,
  brandId: BRAND,
  sourceType: 'search_console',
  method: 'first_party',
  sourceUrl: null,
  dataset: 'Search Console 90 days',
  excerpt: 'Price queries lead',
  redactedItems: 0,
  metric: { label: 'impressions', value: 1200 },
  observedOn: '2026-12-01',
  recordedBy: { type: 'user', id: MEMBER },
  createdAt: AT,
};

const finding: FindingView = {
  id: '01938f3e-0000-7000-8000-0000000000e2' as FindingId,
  tenantId: TENANT,
  brandId: BRAND,
  kind: 'desire',
  audience: null,
  statement: 'Wants clear prices',
  evidenceIds: [evidence.id],
  strength: { evidence: 1, sourceTypes: 1, newestObservedOn: null, label: 'weak' },
  createdBy: { type: 'user', id: MEMBER },
  createdAt: AT,
};

const persona: PersonaView = {
  id: '01938f3e-0000-7000-8000-0000000000e3' as PersonaId,
  tenantId: TENANT,
  brandId: BRAND,
  name: 'Busy professional',
  audience: 'b2c',
  description: 'Works long hours',
  leadGoal: 'booking_request',
  cta: 'Book a session',
  findingIds: [finding.id],
  status: 'confirmed',
  openApprovalId: null,
  lastConfirmedAt: AT,
  decidedBy: MEMBER,
  decidedAt: AT,
  staleSince: null,
  retiredAt: null,
  createdBy: { type: 'agent', id: 'claude-chat:u1' },
  createdAt: AT,
  updatedAt: AT,
  strength: { evidence: 1, sourceTypes: 1, newestObservedOn: '2026-12-01', label: 'weak' },
  freshUntil: '2027-01-26',
  findings: [finding],
};

const owned: OwnedAudience = {
  from: '2026-09-04',
  to: '2026-12-02',
  searchConsole: {
    totalQueries: 1,
    droppedForPersonalData: 0,
    topQueries: [{ query: 'q', impressions: 1, clicks: 0, mentionsHealthCondition: false }],
    intents: [{ theme: 'price', queries: 1, impressions: 1, clicks: 0 }],
    tokens: [],
  },
  ga4: { channels: [], devices: [], landingPages: [] },
  metaAds: { campaigns: [] },
  booking: {
    available: true,
    total: 3,
    services: [{ label: 'A', count: 3 }],
    areas: [],
    repeat: { identifiedCustomers: 1, repeatCustomers: 0, rate: null },
  },
  b2bIcp: { industries: ['Tech'], sizeBands: [], regions: [], roles: [], notes: null },
};

describe('insight DTOs', () => {
  it('leaves absent values out and dates in ISO form', () => {
    expect(toEvidenceDto(evidence)).toEqual({
      id: evidence.id,
      brandId: BRAND,
      sourceType: 'search_console',
      method: 'first_party',
      dataset: 'Search Console 90 days',
      excerpt: 'Price queries lead',
      redactedItems: 0,
      metric: { label: 'impressions', value: 1200 },
      observedOn: '2026-12-01',
      recordedBy: { type: 'user', id: MEMBER },
      createdAt: AT.toISOString(),
    });
    expect(
      toEvidenceDto({ ...evidence, metric: null, sourceUrl: 'https://a.co/' }),
    ).not.toHaveProperty('metric');
    expect(toFindingDto(finding)).not.toHaveProperty('audience');
    expect(toFindingDto(finding).strength).toEqual({ evidence: 1, sourceTypes: 1, label: 'weak' });
    expect(toPersonaDto(persona)).toMatchObject({
      lastConfirmedAt: AT.toISOString(),
      decidedBy: MEMBER,
      freshUntil: '2027-01-26',
      findings: [{ id: finding.id }],
    });
    expect(
      toPersonaDto({ ...persona, freshUntil: null, lastConfirmedAt: null }),
    ).not.toHaveProperty('freshUntil');
  });

  it('maps both booking shapes and the optional ICP', () => {
    expect(toOwnedAudienceDto(owned)).toMatchObject({
      booking: { available: true, repeat: { identifiedCustomers: 1, repeatCustomers: 0 } },
      b2bIcp: { industries: ['Tech'] },
    });
    expect(toOwnedAudienceDto(owned).b2bIcp).not.toHaveProperty('notes');
    const bare = toOwnedAudienceDto({ ...owned, booking: { available: false }, b2bIcp: null });
    expect(bare.booking).toEqual({ available: false });
    expect(bare).not.toHaveProperty('b2bIcp');
    expect(toPersonaLeadsDto({ from: 'a', to: 'b', attributionDays: 30, personas: [] })).toEqual({
      from: 'a',
      to: 'b',
      attributionDays: 30,
      personas: [],
    });
  });
});

describe('createInsightAdapter', () => {
  const fns = {
    listEvidence: vi.fn(() => Promise.resolve(ok([evidence]))),
    recordEvidence: vi.fn(() => Promise.resolve(ok(evidence))),
    listFindings: vi.fn(() => Promise.resolve(ok([finding]))),
    proposeFinding: vi.fn(() => Promise.resolve(ok(finding))),
    addFindingEvidence: vi.fn(() => Promise.resolve(ok(finding))),
    listPersonas: vi.fn(() => Promise.resolve(ok([persona]))),
    getPersona: vi.fn(() => Promise.resolve(ok(persona))),
    proposePersona: vi.fn(() => Promise.resolve(ok(persona))),
    submitPersona: vi.fn(() => Promise.resolve(ok(persona))),
    decidePersona: vi.fn(() => Promise.resolve(ok(persona))),
    retirePersona: vi.fn(() => Promise.resolve(err(new AppError('CONFLICT', 'no')))),
  };
  const service = fns as unknown as InsightService;
  const modelFns = {
    ownedAudience: vi.fn(() => Promise.resolve(ok(owned))),
    personaLeads: vi.fn(() =>
      Promise.resolve(ok({ from: 'a', to: 'b', attributionDays: 30, personas: [] })),
    ),
  };
  const models = modelFns as unknown as InsightReadModels;
  const adapter = createInsightAdapter(service, models);
  const user = { type: 'user', id: MEMBER };

  it('acts as the calling user on the brand and maps every result', async () => {
    expect(await adapter.listEvidence(SCOPE, BRAND, { limit: 5 })).toMatchObject({ ok: true });
    expect(fns.listEvidence).toHaveBeenCalledWith(REF, { limit: 5 });
    await adapter.recordEvidence(SCOPE, BRAND, {
      sourceType: 'pantip',
      method: 'chat_web',
      excerpt: 'x',
      observedOn: '2026-12-01',
    });
    expect(fns.recordEvidence).toHaveBeenCalledWith(REF, expect.anything(), user);
    expect((await adapter.listFindings(SCOPE, BRAND, { limit: 5 })).ok).toBe(true);
    await adapter.proposeFinding(SCOPE, BRAND, { kind: 'desire', statement: 'x', evidenceIds: [] });
    expect(fns.proposeFinding).toHaveBeenCalledWith(REF, expect.anything(), user);
    await adapter.addFindingEvidence(SCOPE, BRAND, finding.id, [evidence.id]);
    expect(fns.addFindingEvidence).toHaveBeenCalledWith(REF, finding.id, [evidence.id], user);
    expect((await adapter.listPersonas(SCOPE, BRAND, { limit: 5 })).ok).toBe(true);
    expect((await adapter.getPersona(SCOPE, BRAND, persona.id)).ok).toBe(true);
    await adapter.proposePersona(
      SCOPE,
      BRAND,
      {
        name: 'n',
        audience: 'b2c',
        description: 'd',
        leadGoal: 'line_add',
        cta: 'c',
        findingIds: [],
      },
      true,
    );
    expect(fns.proposePersona).toHaveBeenCalledWith(REF, expect.anything(), user, {
      submit: true,
    });
    await adapter.submitPersona(SCOPE, BRAND, persona.id);
    expect(fns.submitPersona).toHaveBeenCalledWith(REF, persona.id, user);
    await adapter.decidePersona(SCOPE, BRAND, persona.id, 'reject', 'note');
    expect(fns.decidePersona).toHaveBeenCalledWith(REF, persona.id, 'reject', MEMBER, 'note');
    expect(await adapter.retirePersona(SCOPE, BRAND, persona.id)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect((await adapter.ownedAudience(SCOPE, BRAND, 90)).ok).toBe(true);
    expect(modelFns.ownedAudience).toHaveBeenCalledWith(REF, 90);
    expect((await adapter.personaLeads(SCOPE, BRAND, 30)).ok).toBe(true);
  });
});

describe('createPersonaCheck', () => {
  it('tells content whether a persona is usable, and for which audience', async () => {
    const answers = [
      { usable: true, name: 'n', audience: 'b2b' },
      { usable: false, status: 'not_found' },
      { usable: false, status: 'stale' },
    ];
    const service = {
      personaUse: vi.fn(() => Promise.resolve(answers.shift())),
    } as unknown as InsightService;
    const check = createPersonaCheck(service);
    expect(await check.personaUse(REF, persona.id)).toEqual({ usable: true, audience: 'b2b' });
    expect(await check.personaUse(REF, persona.id)).toEqual({ usable: false, reason: 'not_found' });
    expect(await check.personaUse(REF, persona.id)).toEqual({
      usable: false,
      reason: 'not_confirmed',
    });
  });
});

describe('createOwnedAudienceSource', () => {
  const analyticsFns = {
    searchQueries: vi.fn(() => Promise.resolve([])),
    ga4Breakdown: vi.fn(() => Promise.resolve({ channels: [], devices: [], landingPages: [] })),
    metaCampaigns: vi.fn(() => Promise.resolve([])),
  };
  const analytics = analyticsFns as unknown as AudienceDataStore;
  const catalogue = (services: number) =>
    ({
      listServices: () =>
        Promise.resolve(
          Array.from({ length: services }, (_, i) => ({
            id: `s${String(i)}`,
            name: `Service ${String(i)}`,
          })),
        ),
      listAreas: () => Promise.resolve([{ id: 'a0', name: 'Sathorn' }]),
    }) as unknown as CatalogueService;
  const booking = (serviceId: string, customerId: string | null) => ({
    serviceId,
    areaId: 'a0',
    customerId,
  });
  const pipeline = (result: unknown) => ({ getSettings: () => Promise.resolve(result) }) as never;

  it('passes ranges and limits through to the analytics store', async () => {
    const source = createOwnedAudienceSource({
      analytics,
      catalogue: catalogue(0),
      bookings: {} as BookingService,
      pipeline: pipeline(ok({ configured: false })),
    });
    const range = { from: '2026-09-04', to: '2026-12-02' };
    await source.searchQueries(REF, range, 10);
    await source.ga4Breakdown(REF, range, 5);
    await source.metaCampaigns(REF, range, 5);
    expect(analyticsFns.searchQueries).toHaveBeenCalledWith(REF, range, 10);
    expect(analyticsFns.ga4Breakdown).toHaveBeenCalledWith(REF, range, 5);
    expect(analyticsFns.metaCampaigns).toHaveBeenCalledWith(REF, range, 5);
    expect(await source.bookings(REF, range)).toBeNull();
    expect(await source.icp(REF)).toBeNull();
  });

  it('counts bookings by service and area across 62-day windows and pages, ids only', async () => {
    const calls: { from: Date; to: Date; after: unknown }[] = [];
    const bookings = {
      listBookings: vi.fn(
        (_scope: unknown, filter: { from: Date; to: Date }, page: { after?: unknown }) => {
          calls.push({ from: filter.from, to: filter.to, after: page.after });
          // First window: two pages; second window: one.
          if (calls.length === 1) {
            return Promise.resolve(
              ok({
                items: [booking('s0', 'c1'), booking('s0', 'c1')],
                next: { startsAt: AT, id: 'x' },
              }),
            );
          }
          return Promise.resolve(ok({ items: [booking('s1', null), booking('gone', 'c2')] }));
        },
      ),
    } as unknown as BookingService;
    const source = createOwnedAudienceSource({
      analytics,
      catalogue: catalogue(2),
      bookings,
      pipeline: pipeline(ok({ configured: false })),
    });
    const facts = await source.bookings(REF, { from: '2026-09-04', to: '2026-12-02' });
    expect(calls).toHaveLength(3);
    expect(calls[0]?.from.toISOString()).toBe('2026-09-03T17:00:00.000Z');
    expect(calls[1]?.after).toEqual({ startsAt: AT, id: 'x' });
    expect(calls[2]?.to.toISOString()).toBe('2026-12-02T17:00:00.000Z');
    expect(facts).toEqual({
      total: 6,
      services: [
        { label: 'Service 0', count: 2 },
        { label: 'Service 1', count: 2 },
        { label: 'unknown service', count: 2 },
      ],
      areas: [{ label: 'Sathorn', count: 6 }],
      customerIds: ['c1', 'c1', null, 'c2', null, 'c2'],
    });
  });

  it('stops at the page cap and surfaces booking failures', async () => {
    let listed = 0;
    const endless = {
      listBookings: () => {
        listed += 1;
        return Promise.resolve(ok({ items: [], next: { startsAt: AT, id: 'x' } }));
      },
    } as unknown as BookingService;
    const source = createOwnedAudienceSource({
      analytics,
      catalogue: catalogue(1),
      bookings: endless,
      pipeline: pipeline(ok({ configured: false })),
    });
    await source.bookings(REF, { from: '2026-11-01', to: '2026-11-30' });
    expect(listed).toBe(MAX_BOOKING_PAGES);
    const failing = createOwnedAudienceSource({
      analytics,
      catalogue: catalogue(1),
      bookings: {
        listBookings: () => Promise.resolve(err(new AppError('INTERNAL', 'down'))),
      } as unknown as BookingService,
      pipeline: pipeline(ok({ configured: false })),
    });
    await expect(failing.bookings(REF, { from: '2026-11-01', to: '2026-11-30' })).rejects.toThrow(
      'down',
    );
  });

  it('reads the ICP only when configured, and treats a missing brand as none', async () => {
    const icp = {
      industries: ['Tech'],
      sizeBands: ['51_200'],
      regions: [],
      roles: ['HR'],
      notes: null,
    };
    const read = (result: unknown) =>
      createOwnedAudienceSource({
        analytics,
        catalogue: catalogue(0),
        bookings: {} as BookingService,
        pipeline: pipeline(result),
      }).icp(REF);
    expect(await read(ok({ configured: true, icp }))).toEqual(icp);
    expect(await read(err(new AppError('NOT_FOUND', 'no')))).toBeNull();
    await expect(read(err(new AppError('INTERNAL', 'down')))).rejects.toThrow('down');
  });
});

describe('createPersonaLeadSource', () => {
  it('reads persona items from content and campaign days from analytics', async () => {
    const content = {
      personaItems: () =>
        Promise.resolve([{ itemId: 'i1', personaId: 'p1', publishedAt: AT, extra: true }]),
    } as unknown as ContentInsights;
    const analytics = {
      contentCampaignDays: () =>
        Promise.resolve([
          {
            date: '2026-12-01',
            campaign: 'ct-1',
            sessions: 3,
            keyEvents: 1,
            revenueMinor: 9,
            currency: 'THB',
          },
        ]),
      metaCampaignDays: () =>
        Promise.resolve([
          { date: '2026-12-01', campaignName: 'x', leads: 2, spendMinor: 1, currency: 'THB' },
        ]),
    } as unknown as GrowthDataStore;
    const source = createPersonaLeadSource({ content, analytics });
    const window = { start: AT, end: AT };
    const range = { from: '2026-11-01', to: '2026-12-01' };
    expect(await source.personaItems(REF, window, 10)).toEqual([
      { itemId: 'i1', personaId: 'p1', publishedAt: AT },
    ]);
    expect(await source.contentCampaignDays(REF, range, 10)).toEqual([
      { date: '2026-12-01', campaign: 'ct-1', sessions: 3, keyEvents: 1 },
    ]);
    expect(await source.metaCampaignDays(REF, range, 10)).toEqual([
      { date: '2026-12-01', campaignName: 'x', leads: 2 },
    ]);
  });
});
