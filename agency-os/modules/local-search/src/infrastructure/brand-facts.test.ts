import { AppError, err, ok, type TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { BrandId } from '../domain/ids.js';
import { createLocalSearchBrandFacts } from './brand-facts.js';

const ref = {
  tenantId: '00000000-0000-7000-8000-000000000001' as TenantId,
  brandId: '00000000-0000-7000-8000-000000000002' as BrandId,
};

describe('Local Search brand facts over Brand Brain', () => {
  it('reads the business model and the approved profile', async () => {
    const facts = createLocalSearchBrandFacts({
      getBrand: () =>
        Promise.resolve(ok({ businessModel: 'quote_project', claimPacks: ['financial_return'] })),
      getApprovedProfile: () =>
        Promise.resolve(
          ok({
            profile: {
              serviceAreas: ['ลำปาง'],
              guardrails: { prohibitedClaims: ['คืนทุนแน่นอน'] },
            },
          }),
        ),
    });
    expect(await facts.brandModel(ref)).toEqual({
      businessModel: 'quote_project',
      claimPacks: ['financial_return'],
    });
    expect(await facts.approvedProfile(ref)).toEqual({
      serviceAreas: ['ลำปาง'],
      prohibitedClaims: ['คืนทุนแน่นอน'],
    });
  });

  it('answers null for a brand or profile the tenant does not have', async () => {
    const facts = createLocalSearchBrandFacts({
      getBrand: () => Promise.resolve(err(new AppError('NOT_FOUND', 'Brand not found'))),
      getApprovedProfile: () => Promise.resolve(err(new AppError('NOT_FOUND', 'No profile'))),
    });
    expect(await facts.brandModel(ref)).toBeNull();
    expect(await facts.approvedProfile(ref)).toBeNull();
  });

  it('propagates any other Brand Brain failure', async () => {
    const facts = createLocalSearchBrandFacts({
      getBrand: () => Promise.resolve(err(new AppError('INTERNAL', 'db down'))),
      getApprovedProfile: () => Promise.resolve(err(new AppError('INTERNAL', 'db down'))),
    });
    await expect(facts.brandModel(ref)).rejects.toThrow('db down');
    await expect(facts.approvedProfile(ref)).rejects.toThrow('db down');
  });
});
