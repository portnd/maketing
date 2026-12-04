import type { AppError, Result } from '@agency-os/kernel';
import type { BrandModelFacts } from '@agency-os/onboarding/contract';
import type { BrandFacts, BrandRef } from '../application/ports.js';

/** The part of Brand Brain's public service the Local Search engine reads. */
export interface BrandBrainReader {
  getBrand(ref: BrandRef): Promise<Result<BrandModelFacts, AppError>>;
  getApprovedProfile(ref: BrandRef): Promise<
    Result<
      {
        readonly profile: {
          readonly serviceAreas: readonly string[];
          readonly guardrails: { readonly prohibitedClaims: readonly string[] };
        };
      },
      AppError
    >
  >;
}

/**
 * How the brand sells and what its approved profile says, through Brand Brain's public service
 * (the API and the worker compose it the same way). NOT_FOUND is an answer (null); any other
 * failure propagates.
 */
export function createLocalSearchBrandFacts(brandBrain: BrandBrainReader): BrandFacts {
  return {
    async brandModel(ref) {
      const brand = await brandBrain.getBrand(ref);
      if (brand.ok) {
        return { businessModel: brand.value.businessModel, claimPacks: brand.value.claimPacks };
      }
      if (brand.error.code === 'NOT_FOUND') return null;
      throw brand.error;
    },
    async approvedProfile(ref) {
      const approved = await brandBrain.getApprovedProfile(ref);
      if (approved.ok) {
        return {
          serviceAreas: approved.value.profile.serviceAreas,
          prohibitedClaims: approved.value.profile.guardrails.prohibitedClaims,
        };
      }
      if (approved.error.code === 'NOT_FOUND') return null;
      throw approved.error;
    },
  };
}
