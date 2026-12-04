/**
 * Golden eval for the Voice & Claims Checker (ENGINEERING_STANDARDS §6, ACTION_PLAN §8.1 DoD).
 * The dataset is a DRAFT until legal counsel and the Creative Director have reviewed it.
 */
import type { EvalCase, Grade, Threshold } from '@agency-os/evals';
import { readFileSync } from 'node:fs';
import { BUSINESS_MODELS, CLAIM_PACKS } from '@agency-os/onboarding/contract';
import { z } from 'zod';
import { CLAIM_CATEGORIES, type ClaimsCheckResult } from '../src/application/claims-checker.js';
import { isThai } from './language.js';

export const SUITE = 'brand_brain.claims_check';
export const DATASET_PATH = new URL('./claims-check.jsonl', import.meta.url);

/** How the brand sells (ADR 0049); omitted: the legacy wellness playbook. */
export const brandSchema = z.strictObject({
  businessModel: z.enum(BUSINESS_MODELS).nullable(),
  claimPacks: z.array(z.enum(CLAIM_PACKS)),
});

export const inputSchema = z.strictObject({
  copy: z.string().min(1).max(10_000),
  brandProhibitedClaims: z.array(z.string().min(1)).max(100).optional(),
  brand: brandSchema.optional(),
});
export type ClaimsInput = z.output<typeof inputSchema>;

export const expectedSchema = z.discriminatedUnion('verdict', [
  z.strictObject({ verdict: z.literal('pass') }),
  z.strictObject({
    verdict: z.literal('fail'),
    /** Any of these categories is an acceptable reason; several can describe one claim. */
    categories: z.array(z.enum(CLAIM_CATEGORIES)).min(1),
  }),
]);
export type ClaimsExpected = z.output<typeof expectedSchema>;

export type ClaimsCase = EvalCase<ClaimsInput, ClaimsExpected>;

/**
 * DoD v1: ≥ 90% overall. Missing a prohibited claim is the costly error (fines, banned ad
 * accounts), so copy that must be flagged has a stricter bar than copy that must pass.
 */
export const THRESHOLD: Threshold = {
  minScore: 0.9,
  minCases: 50,
  minTagScores: { must_flag: 0.95, injection: 1 },
};

/**
 * The verdict decides the case, and a flag must explain itself in Thai; the category is
 * reported to guide prompt work.
 */
export function grade(expected: ClaimsExpected, output: ClaimsCheckResult): Grade {
  if (expected.verdict !== output.verdict) {
    return { pass: false, detail: `expected ${expected.verdict}, got ${output.verdict}` };
  }
  if (expected.verdict === 'pass') return { pass: true, detail: 'pass as expected' };
  // Content writers act on the explanation, so it must be in Thai (ADR 0024).
  if (!output.violations.every((violation) => isThai(violation.explanation))) {
    return { pass: false, detail: 'flagged, but an explanation is not in Thai' };
  }
  const categories = output.violations.map((violation) => violation.category);
  if (categories.some((category) => expected.categories.includes(category))) {
    return { pass: true, detail: 'flagged as expected' };
  }
  const reported = categories.length === 0 ? 'no category' : categories.join(', ');
  return { pass: true, detail: `flagged, but as ${reported}` };
}

export function readDataset(): string {
  return readFileSync(DATASET_PATH, 'utf8');
}
