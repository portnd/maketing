import type { AppError, Result } from '@agency-os/kernel';
import type { BrandModelFacts } from '@agency-os/onboarding/contract';
import type { BrandFacts, BrandRef } from '../application/ports.js';

/** The part of Brand Brain's service the insight module uses. */
export interface BrandBrainReader {
  getBrand(ref: BrandRef): Promise<Result<BrandModelFacts, AppError>>;
  getApprovedProfile(
    ref: BrandRef,
  ): Promise<Result<{ readonly profile: { readonly serviceAreas: readonly string[] } }, AppError>>;
}

/** NOT_FOUND is an answer (undefined); any other failure propagates. */
function orUndefined<T>(result: Result<T, AppError>): T | undefined {
  if (result.ok) return result.value;
  if (result.error.code === 'NOT_FOUND') return undefined;
  throw result.error;
}

/**
 * What Brand Brain says about the brand: whether it exists, how it sells (ADR 0049) and its
 * approved service areas.
 */
export function createBrandFacts(brandBrain: BrandBrainReader): BrandFacts {
  return {
    async brandExists(ref) {
      return orUndefined(await brandBrain.getBrand(ref)) !== undefined;
    },
    async brandModel(ref) {
      const brand = orUndefined(await brandBrain.getBrand(ref));
      return brand === undefined
        ? null
        : { businessModel: brand.businessModel, claimPacks: brand.claimPacks };
    },
    async serviceAreas(ref) {
      return orUndefined(await brandBrain.getApprovedProfile(ref))?.profile.serviceAreas ?? [];
    },
  };
}
