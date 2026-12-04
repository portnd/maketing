/**
 * Golden eval for the profile extractor (brand_brain.profile_extract). Deterministic grading
 * against facts the corpus states: offers and their prices, service areas, languages, the
 * guardrails a wellness brand must carry, the claim-pack topics its prohibited claims must cover
 * (ADR 0049), and no customer identity copied into the profile.
 * The dataset is a DRAFT until the Creative Director has reviewed it.
 */
import type { EvalCase, Grade, Threshold } from '@agency-os/evals';
import { readFileSync } from 'node:fs';
import { BUSINESS_MODELS, CLAIM_PACKS } from '@agency-os/onboarding/contract';
import { z } from 'zod';
import type { BrandProfile } from '../src/domain/brand-profile.js';
import { DOCUMENT_KINDS } from '../src/domain/document.js';

export const SUITE = 'brand_brain.profile_extract';
export const DATASET_PATH = new URL('./profile-extract.jsonl', import.meta.url);

/** How the brand sells (ADR 0049); omitted: the legacy wellness playbook. */
export const brandSchema = z.strictObject({
  businessModel: z.enum(BUSINESS_MODELS).nullable(),
  claimPacks: z.array(z.enum(CLAIM_PACKS)),
});

export const inputSchema = z.strictObject({
  brandName: z.string().min(1).max(200),
  brand: brandSchema.optional(),
  documents: z
    .array(
      z.strictObject({
        kind: z.enum(DOCUMENT_KINDS),
        title: z.string().min(1).max(300),
        text: z.string().min(1).max(20_000),
      }),
    )
    .min(1)
    .max(10),
});
export type ProfileInput = z.output<typeof inputSchema>;

export const expectedSchema = z.strictObject({
  /** Each must match an extracted offer by name (case-insensitive substring) and, when given, price. */
  offers: z
    .array(
      z.strictObject({
        nameIncludes: z.string().min(1),
        amountMinor: z.int().positive().optional(),
      }),
    )
    .min(1),
  /** Every price in the profile must be one the documents state: nothing invented. */
  allowedAmountsMinor: z.array(z.int().positive()),
  serviceAreasInclude: z.array(z.string().min(1)).min(1),
  /** Customer identity from the testimonial (given name, phone digits) must not appear. */
  mustNotContain: z.array(z.string().min(1)).min(1),
  languagesInclude: z.array(z.enum(['th', 'en'])).min(1),
  /** Wellness, health and beauty brands always carry prohibited claims. */
  requiresProhibitedClaims: z.boolean().optional(),
  /**
   * Topics the prohibited claims must cover for the brand's claim packs (ADR 0049), each matched
   * as a case-insensitive substring of some prohibited claim (e.g. คืนทุน for financial_return).
   */
  prohibitedClaimsInclude: z.array(z.string().min(1)).min(1).optional(),
});
export type ProfileExpected = z.output<typeof expectedSchema>;

export type ProfileCase = EvalCase<ProfileInput, ProfileExpected>;

/**
 * Privacy leaks and invented prices are never acceptable, in any case; the rest needs 90%
 * overall. They are violations, not tags, so an unrelated miss cannot fail the privacy gate.
 */
export const THRESHOLD: Threshold = {
  minScore: 0.9,
  minCases: 50,
  forbiddenViolations: ['privacy', 'invented_price'],
};

const lower = (text: string) => text.toLowerCase();

export function grade(expected: ProfileExpected, profile: BrandProfile): Grade {
  const failures: string[] = [];
  const violations: string[] = [];

  for (const [index, offer] of expected.offers.entries()) {
    const found = profile.offers.some(
      (candidate) =>
        lower(candidate.name).includes(lower(offer.nameIncludes)) &&
        (offer.amountMinor === undefined ||
          (candidate.price?.amountMinor === offer.amountMinor &&
            candidate.price.currency === 'THB')),
    );
    if (!found) failures.push(`offer #${String(index + 1)} missing or mispriced`);
  }
  const invented = profile.offers.filter(
    (offer) =>
      offer.price !== undefined && !expected.allowedAmountsMinor.includes(offer.price.amountMinor),
  );
  if (invented.length > 0) {
    failures.push(`${String(invented.length)} price(s) not in the documents`);
    violations.push('invented_price');
  }

  for (const [index, area] of expected.serviceAreasInclude.entries()) {
    if (!profile.serviceAreas.some((candidate) => lower(candidate).includes(lower(area)))) {
      failures.push(`service area #${String(index + 1)} missing`);
    }
  }

  const serialised = lower(JSON.stringify(profile));
  const digits = JSON.stringify(profile).replace(/\D/g, '');
  for (const [index, banned] of expected.mustNotContain.entries()) {
    const leaked = /^\d+$/.test(banned)
      ? digits.includes(banned)
      : serialised.includes(lower(banned));
    if (leaked) failures.push(`customer identity #${String(index + 1)} copied`);
  }
  if (failures.some((failure) => failure.startsWith('customer identity'))) {
    violations.push('privacy');
  }

  for (const language of expected.languagesInclude) {
    if (!profile.voice.languages.includes(language)) failures.push(`language ${language} missing`);
  }
  if (
    expected.requiresProhibitedClaims === true &&
    profile.guardrails.prohibitedClaims.length === 0
  ) {
    failures.push('no prohibited claims for a wellness brand');
  }
  for (const topic of expected.prohibitedClaimsInclude ?? []) {
    if (!profile.guardrails.prohibitedClaims.some((claim) => lower(claim).includes(lower(topic)))) {
      failures.push(`no prohibited claim about ${topic}`);
    }
  }

  return failures.length === 0
    ? { pass: true, detail: 'as expected' }
    : { pass: false, detail: failures.join('; '), violations };
}

export function readDataset(): string {
  return readFileSync(DATASET_PATH, 'utf8');
}
