import type { AppError, Result } from '@agency-os/kernel';
import type { BrandFacts, BrandRef } from '../application/ports.js';

/** The part of Brand Brain's service the insight module uses. */
export interface BrandBrainReader {
  getBrand(ref: BrandRef): Promise<Result<unknown, AppError>>;
}

/** Whether the brand exists; NOT_FOUND is an answer, any other failure propagates. */
export function createBrandFacts(brandBrain: BrandBrainReader): BrandFacts {
  return {
    async brandExists(ref) {
      const result = await brandBrain.getBrand(ref);
      if (result.ok) return true;
      if (result.error.code === 'NOT_FOUND') return false;
      throw result.error;
    },
  };
}
