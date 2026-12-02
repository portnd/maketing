import { describe, expect, it } from 'vitest';
import { brandProfileSchema, PROFILE_EXTRACT_INSTRUCTIONS } from './contract.js';
import { brandProfileSchema as domainSchema } from './domain/brand-profile.js';

describe('Brand Brain contract subpath', () => {
  it('exposes the same profile schema the API enforces', () => {
    expect(brandProfileSchema).toBe(domainSchema);
  });

  it('carries the drafting rules, including the health-claim guardrail', () => {
    expect(PROFILE_EXTRACT_INSTRUCTIONS).toContain('Never invent prices');
    expect(PROFILE_EXTRACT_INSTRUCTIONS).toContain('curing or treating illness');
  });
});
