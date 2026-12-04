import { AppError, err, ok, type TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type {
  BrandFacts,
  ConnectionFact,
  RecordedStatus,
  LocalSearchFact,
  ResearchFact,
} from '../domain/readiness.js';
import type { BrandId } from '../domain/registry.js';
import { createOnboardingService } from './onboarding-service.js';
import type { RequirementStatusStore } from './ports.js';

const REF = {
  tenantId: '01938f3e-0000-7000-8000-000000000001' as TenantId,
  brandId: '01938f3e-0000-7000-8000-000000000002' as BrandId,
};
const ACTOR = { type: 'user' as const, id: 'user-1' };
const AT = new Date('2026-12-02T03:00:00.000Z');

function fakeStore(rows: RecordedStatus[] = []) {
  const calls: unknown[] = [];
  const store: RequirementStatusStore & { failNext?: AppError } = {
    list: () => Promise.resolve(rows),
    record: (ref, change) => {
      calls.push({ ref, change });
      if (store.failNext !== undefined) return Promise.resolve(err(store.failNext));
      return Promise.resolve(
        ok({
          key: change.key,
          status: change.status,
          owner: change.owner,
          note: change.note,
          evidenceUrl: change.evidenceUrl,
          updatedAt: AT,
        }),
      );
    },
  };
  return { store, calls };
}

function service(options: {
  readonly rows?: RecordedStatus[];
  readonly brand?: BrandFacts | AppError;
  readonly connections?: readonly ConnectionFact[];
  readonly research?: ResearchFact;
  readonly localSearch?: LocalSearchFact;
}) {
  const { store, calls } = fakeStore(options.rows);
  const seen: string[] = [];
  const brand = options.brand ?? {
    businessModel: null,
    claimPacks: [],
    documents: {},
    approvedProfileVersion: null,
  };
  return {
    calls,
    seen,
    store,
    service: createOnboardingService({
      store,
      brandFacts: {
        brandFacts: (ref) => {
          seen.push(`brand:${ref.brandId}`);
          return Promise.resolve(brand instanceof AppError ? err(brand) : ok(brand));
        },
      },
      connectionFacts: {
        connections: (ref) => {
          seen.push(`connections:${ref.brandId}`);
          return Promise.resolve(options.connections ?? []);
        },
      },
      researchFacts: {
        research: (ref) => {
          seen.push(`research:${ref.brandId}`);
          return Promise.resolve(options.research ?? { stage: null, approvedDossierVersion: null });
        },
      },
      localSearchFacts: {
        localSearch: (ref) => {
          seen.push(`local_search:${ref.brandId}`);
          return Promise.resolve(
            options.localSearch ?? { locations: 0, managerAccess: 0, verified: 0 },
          );
        },
      },
    }),
  };
}

describe('onboarding service', () => {
  describe('getReadiness', () => {
    it('reports the brand on its business-model playbook', async () => {
      const { service: onboarding } = service({
        brand: {
          businessModel: 'quote_project',
          claimPacks: ['financial_return'],
          documents: {},
          approvedProfileVersion: null,
        },
      });
      const result = await onboarding.getReadiness(REF);
      if (!result.ok) throw result.error;
      expect(result.value.businessModel).toBe('quote_project');
      expect(result.value.claimPacks).toEqual(['financial_return']);
      expect(result.value.engineOrder.slice(0, 3)).toEqual([
        'brand_brain',
        'compliance',
        'research',
      ]);
      expect(result.value.requirements.some((r) => r.engine === 'booking')).toBe(false);
    });

    it('combines Brand Brain facts, data connections, research and recorded statuses', async () => {
      const { service: onboarding, seen } = service({
        brand: {
          businessModel: null,
          claimPacks: [],
          documents: { service_doc: 1 },
          approvedProfileVersion: 2,
        },
        connections: [{ provider: 'ga4', status: 'active', syncedThrough: '2026-11-28' }],
        research: { stage: 'approved', approvedDossierVersion: 3 },
        localSearch: { locations: 1, managerAccess: 1, verified: 0 },
        rows: [
          {
            key: 'booking.services',
            status: 'provided',
            owner: 'client',
            note: 'ส่งมาทาง LINE',
            evidenceUrl: null,
            updatedAt: AT,
          },
        ],
      });
      const result = await onboarding.getReadiness(REF);
      expect(seen.sort()).toEqual([
        `brand:${REF.brandId}`,
        `connections:${REF.brandId}`,
        `local_search:${REF.brandId}`,
        `research:${REF.brandId}`,
      ]);
      if (!result.ok) throw result.error;
      const byKey = Object.fromEntries(result.value.requirements.map((r) => [r.key, r]));
      expect(byKey['brand_brain.services_pricing']?.status).toBe('verified');
      expect(byKey['brand_brain.approved_profile']?.status).toBe('verified');
      expect(byKey['reporting.ga4']?.status).toBe('verified');
      expect(byKey['reporting.search_console']?.status).toBe('missing');
      expect(byKey['research.dossier_approved']).toMatchObject({
        status: 'verified',
        note: 'อนุมัติแล้ว (Research Dossier เวอร์ชัน 3)',
      });
      expect(result.value.engines.find((e) => e.engine === 'research')?.ready).toBe(true);
      expect(byKey['local_search.google_business_profile_manager']?.status).toBe('verified');
      expect(result.value.engines.find((e) => e.engine === 'local_search')?.openBlockers).toEqual([
        'local_search.location_verified',
      ]);
      expect(byKey['booking.services']).toMatchObject({
        status: 'provided',
        note: 'ส่งมาทาง LINE',
        updatedAt: AT,
      });
      expect(result.value.engines.find((e) => e.engine === 'brand_brain')?.ready).toBe(true);
      expect(result.value.engines.find((e) => e.engine === 'reporting')?.openBlockers).toEqual([
        'reporting.search_console',
      ]);
    });

    it('answers not found for a brand the tenant does not have', async () => {
      const { service: onboarding } = service({
        brand: new AppError('NOT_FOUND', 'Brand not found'),
      });
      expect(await onboarding.getReadiness(REF)).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
    });
  });

  describe('setRequirementStatus', () => {
    it('records a validated change with its actor and returns it as the report shows it', async () => {
      const { service: onboarding, calls } = service({});
      const result = await onboarding.setRequirementStatus({
        ...REF,
        key: 'media.approved_budget',
        status: 'verified',
        note: ' อนุมัติทางอีเมล ',
        actor: ACTOR,
      });
      expect(calls).toEqual([
        {
          ref: REF,
          change: {
            key: 'media.approved_budget',
            status: 'verified',
            owner: 'client',
            note: 'อนุมัติทางอีเมล',
            evidenceUrl: null,
            actor: ACTOR,
          },
        },
      ]);
      expect(result).toEqual({
        ok: true,
        value: {
          key: 'media.approved_budget',
          engine: 'media',
          label: 'งบโฆษณาที่ลูกค้าอนุมัติ',
          howToObtain: 'ลูกค้ายืนยันงบรายเดือนเป็นลายลักษณ์อักษร',
          level: 'blocker',
          source: 'manual',
          status: 'verified',
          owner: 'client',
          note: 'อนุมัติทางอีเมล',
          evidenceUrl: null,
          updatedAt: AT,
        },
      });
    });

    it('stores nothing when the change is invalid', async () => {
      const { service: onboarding, calls } = service({});
      expect(
        await onboarding.setRequirementStatus({
          ...REF,
          key: 'reporting.ga4',
          status: 'verified',
          note: 'x',
          actor: ACTOR,
        }),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
      expect(calls).toEqual([]);
    });

    it('passes the store refusal through (an unknown brand)', async () => {
      const { service: onboarding, store } = service({});
      store.failNext = new AppError('NOT_FOUND', 'Brand not found');
      expect(
        await onboarding.setRequirementStatus({
          ...REF,
          key: 'booking.services',
          status: 'requested',
          actor: ACTOR,
        }),
      ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    });
  });
});
