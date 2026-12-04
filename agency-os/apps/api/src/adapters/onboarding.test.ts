import { PROVIDERS, type ConnectionView } from '@agency-os/analytics';
import { DOCUMENT_KINDS, type BrandSummary } from '@agency-os/brand-brain';
import { AppError, err, ok, type TenantId, type UserId } from '@agency-os/kernel';
import { REQUIREMENTS, type BrandId, type OnboardingService } from '@agency-os/onboarding';
import { describe, expect, it, vi } from 'vitest';
import {
  createAnalyticsFacts,
  createBrandBrainFacts,
  createOnboardingAdapter,
  createResearchFacts,
  toReadinessDto,
} from './onboarding.js';

const REF = {
  tenantId: '01938f3e-0000-7000-8000-000000000001' as TenantId,
  brandId: '01938f3e-0000-7000-8000-000000000002' as BrandId,
};
const SCOPE = { tenantId: REF.tenantId, userId: '01938f3e-0000-7000-8000-0000000000a1' as UserId };
const AT = new Date('2026-12-02T03:00:00.000Z');

describe('onboarding adapters', () => {
  it('names only document kinds and providers the other modules have', () => {
    const facts = REQUIREMENTS.flatMap((requirement) =>
      requirement.source === 'auto' ? [requirement.fact] : [],
    );
    const kinds = facts.flatMap((fact) => (fact.kind === 'documents' ? [fact.documentKind] : []));
    const providers = facts.flatMap((fact) => (fact.kind === 'connection' ? [fact.provider] : []));
    expect(kinds.length).toBeGreaterThan(0);
    expect(providers.length).toBeGreaterThan(0);
    expect(kinds.filter((kind) => !(DOCUMENT_KINDS as readonly string[]).includes(kind))).toEqual(
      [],
    );
    expect(providers.filter((provider) => !PROVIDERS.includes(provider))).toEqual([]);
  });

  describe('createBrandBrainFacts', () => {
    it('counts usable documents per kind, leaving out failed ones and notes', async () => {
      const summary: BrandSummary = {
        documents: [
          { kind: 'faq', status: 'pending', count: 2 },
          { kind: 'note', status: 'embedded', count: 4 },
          { kind: 'service_doc', status: 'embedded', count: 1 },
          { kind: 'service_doc', status: 'pending', count: 2 },
          { kind: 'website', status: 'failed', count: 3 },
        ],
        approvedProfileVersion: 2,
        businessModel: 'quote_project',
        claimPacks: ['financial_return'],
      };
      const summarizeBrand = vi.fn(() => Promise.resolve(ok(summary)));
      const facts = await createBrandBrainFacts({ summarizeBrand }).brandFacts(REF);
      expect(summarizeBrand).toHaveBeenCalledWith(REF);
      expect(facts).toEqual(
        ok({
          businessModel: 'quote_project',
          claimPacks: ['financial_return'],
          documents: { faq: 2, service_doc: 3 },
          approvedProfileVersion: 2,
        }),
      );
    });

    it('passes not found through', async () => {
      const summarizeBrand = () =>
        Promise.resolve(err(new AppError('NOT_FOUND', 'Brand not found')));
      expect(await createBrandBrainFacts({ summarizeBrand }).brandFacts(REF)).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
    });
  });

  it('createAnalyticsFacts keeps provider, status and sync progress only', async () => {
    const view = (overrides: Partial<ConnectionView>): ConnectionView => ({
      id: '01938f3e-0000-7000-8000-0000000000c1' as ConnectionView['id'],
      brandId: REF.brandId,
      provider: 'ga4',
      externalAccount: 'properties/1',
      status: 'active',
      historyStart: '2025-10-01' as ConnectionView['historyStart'],
      syncedThrough: null,
      lastSyncedAt: null,
      lastError: 'secret detail',
      createdAt: AT,
      ...overrides,
    });
    const listConnections = vi.fn(() =>
      Promise.resolve([
        view({}),
        view({
          provider: 'search_console',
          syncedThrough: '2026-11-28' as ConnectionView['historyStart'],
        }),
      ]),
    );
    expect(await createAnalyticsFacts({ listConnections }).connections(REF)).toEqual([
      { provider: 'ga4', status: 'active', syncedThrough: null },
      { provider: 'search_console', status: 'active', syncedThrough: '2026-11-28' },
    ]);
    expect(listConnections).toHaveBeenCalledWith(REF);
  });

  it('createResearchFacts reads the program stage and approved dossier, or none', async () => {
    const program = {
      stage: 'approved' as const,
      approvedDossierVersion: 2,
    };
    const getProgram = vi
      .fn()
      .mockResolvedValueOnce(ok({ program }))
      .mockResolvedValueOnce(ok({ program: null }))
      .mockResolvedValueOnce(err(new AppError('NOT_FOUND', 'Brand not found')));
    const facts = createResearchFacts({ getProgram });
    expect(await facts.research(REF)).toEqual({ stage: 'approved', approvedDossierVersion: 2 });
    expect(await facts.research(REF)).toEqual({ stage: null, approvedDossierVersion: null });
    expect(await facts.research(REF)).toEqual({ stage: null, approvedDossierVersion: null });
    expect(getProgram).toHaveBeenCalledWith(REF);
  });

  it('toReadinessDto leaves out empty fields and writes dates as ISO strings', () => {
    expect(
      toReadinessDto({
        businessModel: 'quote_project',
        claimPacks: ['financial_return'],
        engineOrder: ['media', 'reporting'],
        score: 50,
        engines: [
          {
            engine: 'media',
            label: 'โฆษณา (Media)',
            ready: false,
            score: 0,
            openBlockers: ['media.approved_budget'],
          },
        ],
        requirements: [
          {
            key: 'media.approved_budget',
            engine: 'media',
            label: 'งบ',
            howToObtain: 'ถาม',
            level: 'blocker',
            source: 'manual',
            status: 'verified',
            owner: 'client',
            note: 'ok',
            evidenceUrl: 'https://example.com/x',
            updatedAt: AT,
          },
          {
            key: 'reporting.ga4',
            engine: 'reporting',
            label: 'GA4',
            howToObtain: 'เชื่อม',
            level: 'blocker',
            source: 'auto',
            status: 'missing',
            owner: 'client',
            note: null,
            evidenceUrl: null,
            updatedAt: null,
          },
        ],
      }),
    ).toEqual({
      businessModel: 'quote_project',
      claimPacks: ['financial_return'],
      engineOrder: ['media', 'reporting'],
      score: 50,
      engines: [
        {
          engine: 'media',
          label: 'โฆษณา (Media)',
          ready: false,
          score: 0,
          openBlockers: ['media.approved_budget'],
        },
      ],
      requirements: [
        {
          key: 'media.approved_budget',
          engine: 'media',
          label: 'งบ',
          howToObtain: 'ถาม',
          level: 'blocker',
          source: 'manual',
          status: 'verified',
          owner: 'client',
          note: 'ok',
          evidenceUrl: 'https://example.com/x',
          updatedAt: '2026-12-02T03:00:00.000Z',
        },
        {
          key: 'reporting.ga4',
          engine: 'reporting',
          label: 'GA4',
          howToObtain: 'เชื่อม',
          level: 'blocker',
          source: 'auto',
          status: 'missing',
          owner: 'client',
        },
      ],
    });
  });

  it('createOnboardingAdapter acts as the signed-in user in the tenant scope', async () => {
    const getReadiness = vi.fn<OnboardingService['getReadiness']>(() =>
      Promise.resolve(
        ok({
          businessModel: null,
          claimPacks: ['health_wellness' as const],
          engineOrder: [],
          score: 100,
          engines: [],
          requirements: [],
        }),
      ),
    );
    const setRequirementStatus = vi.fn<OnboardingService['setRequirementStatus']>(() =>
      Promise.resolve(
        ok({
          key: 'booking.services',
          engine: 'booking' as const,
          label: 'บริการ',
          howToObtain: 'ถาม',
          level: 'blocker' as const,
          source: 'manual' as const,
          status: 'requested' as const,
          owner: 'client' as const,
          note: null,
          evidenceUrl: null,
          updatedAt: AT,
        }),
      ),
    );
    const adapter = createOnboardingAdapter({ getReadiness, setRequirementStatus });
    expect(await adapter.getReadiness(SCOPE, REF.brandId)).toEqual(
      ok({
        businessModel: null,
        claimPacks: ['health_wellness'],
        engineOrder: [],
        score: 100,
        engines: [],
        requirements: [],
      }),
    );
    expect(getReadiness).toHaveBeenCalledWith(REF);
    const set = await adapter.setRequirementStatus(SCOPE, REF.brandId, 'booking.services', {
      status: 'requested',
    });
    expect(set).toMatchObject({
      ok: true,
      value: { key: 'booking.services', updatedAt: AT.toISOString() },
    });
    expect(setRequirementStatus).toHaveBeenCalledWith({
      ...REF,
      key: 'booking.services',
      status: 'requested',
      owner: undefined,
      note: undefined,
      evidenceUrl: undefined,
      actor: { type: 'user', id: SCOPE.userId },
    });
  });
});
