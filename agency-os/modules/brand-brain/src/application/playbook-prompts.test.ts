import { readFileSync } from 'node:fs';
import { BUSINESS_MODELS, CLAIM_PACKS, type ClaimPack } from '@agency-os/onboarding/contract';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ANSWER_INSTRUCTIONS, answerInstructions } from './brand-answerer.js';
import {
  BUSINESS_MODEL_DESCRIPTIONS,
  CLAIMS_CHECK_INSTRUCTIONS,
  claimsCheckInstructions,
} from './claims-checker.js';
import { PROFILE_EXTRACT_INSTRUCTIONS, profileExtractInstructions } from './profile-extractor.js';

/** The instructions as they were before playbooks (ADR 0049), frozen. */
const legacy = (name: string) =>
  readFileSync(new URL(`../../test/legacy-prompts/${name}.txt`, import.meta.url), 'utf8');

const LEGACY = { businessModel: null, claimPacks: [] } as const;
const SOLAR = { businessModel: 'quote_project', claimPacks: ['financial_return'] } as const;
const SHOP = { businessModel: 'ecommerce', claimPacks: [] } as const;

describe('legacy brands keep the instructions from before playbooks, word for word', () => {
  it.each([
    ['claims-check', CLAIMS_CHECK_INSTRUCTIONS, claimsCheckInstructions(LEGACY)],
    ['answer', ANSWER_INSTRUCTIONS, answerInstructions(LEGACY)],
    ['profile-extract', PROFILE_EXTRACT_INSTRUCTIONS, profileExtractInstructions(LEGACY)],
  ])('%s', (name, constant, built) => {
    expect(constant).toBe(legacy(name));
    expect(built).toBe(legacy(name));
  });
});

describe('claimsCheckInstructions', () => {
  it('reviews a solar installer for financial guarantees, not medical claims', () => {
    const text = claimsCheckInstructions(SOLAR);
    expect(text).toContain(
      `a business in Thailand that sells ${BUSINESS_MODEL_DESCRIPTIONS.quote_project}.`,
    );
    expect(text).not.toMatch(/sound healing|medical_cure|medical_condition|replaces_medical_care/);
    expect(text).toContain('- financial_guarantee: promises a financial result as certain');
    expect(text).toContain('ค่าไฟเป็นศูนย์');
    expect(text).toContain('forbid misleading claims');
    expect(text).toContain('are allowed.');
    expect(text).toContain('- guaranteed_outcome:');
    expect(text).toContain('- brand_prohibited:');
    expect(text).toContain('a claim the rules above forbid, flag it');
    expect(text).not.toContain('It also covers');
  });

  it('keeps the wellness categories for a classified brand with health_wellness', () => {
    const text = claimsCheckInstructions({
      businessModel: 'service_booking',
      claimPacks: ['health_wellness'],
    });
    expect(text).toContain(BUSINESS_MODEL_DESCRIPTIONS.service_booking);
    expect(text).not.toContain('sound healing');
    expect(text).toContain('- medical_cure:');
    expect(text).toContain('forbid presenting such a service as medical');
    expect(text).not.toContain('financial_guarantee');
  });

  it('covers guaranteed and risk-free returns with regulated_finance, alone or with financial_return', () => {
    const alone = claimsCheckInstructions({
      businessModel: 'lead_gen',
      claimPacks: ['regulated_finance'],
    });
    expect(alone).toContain('- financial_guarantee: promises guaranteed or risk-free investment');
    expect(alone).not.toContain('are allowed.');
    const both = claimsCheckInstructions({
      businessModel: 'lead_gen',
      claimPacks: ['financial_return', 'regulated_finance'],
    });
    expect(both).toContain('  It also covers guaranteed or risk-free investment returns');
    expect(both.match(/- financial_guarantee:/g)).toHaveLength(1);
  });

  it('describes a shop with no packs with the general rules only', () => {
    const text = claimsCheckInstructions(SHOP);
    expect(text).toContain('sells products online.');
    expect(text).not.toMatch(/financial_guarantee|medical_/);
  });

  it('always names guaranteed outcomes, pseudo-science and brand prohibitions', () => {
    fc.assert(
      fc.property(
        fc.option(fc.constantFrom(...BUSINESS_MODELS), { nil: null }),
        fc.subarray([...CLAIM_PACKS]),
        (businessModel, claimPacks: ClaimPack[]) => {
          const text = claimsCheckInstructions({ businessModel, claimPacks });
          for (const category of ['guaranteed_outcome', 'pseudo_scientific', 'brand_prohibited']) {
            expect(text).toContain(`- ${category}:`);
          }
          expect(text.includes('- medical_cure:')).toBe(
            businessModel === null || claimPacks.includes('health_wellness'),
          );
        },
      ),
    );
  });
});

describe('answerInstructions', () => {
  it('talks money only as estimates for a solar installer and hands off quotes', () => {
    const text = answerInstructions(SOLAR);
    expect(text).toContain('Savings, payback, bills and returns: only as estimates');
    expect(text).toContain('a quotation or site survey');
    expect(text).not.toContain("customer's own health");
    expect(text).toContain('Never guarantee results');
  });

  it('keeps the health handoff with health_wellness and adds the regulated finance rule', () => {
    const text = answerInstructions({
      businessModel: 'service_booking',
      claimPacks: ['health_wellness', 'regulated_finance'],
    });
    expect(text).toContain("Questions about the customer's own health always need a human");
    expect(text).toContain('Never make medical or health claims');
    expect(text).toContain('never say anything is risk-free');
    expect(text).not.toContain('only as estimates');
  });
});

describe('profileExtractInstructions', () => {
  it("seeds a solar installer's prohibited claims from its model and packs", () => {
    const text = profileExtractInstructions(SOLAR);
    expect(text).toContain(
      '- guardrails.prohibitedClaims: claims this brand must never make. It always includes savings, payback or returns stated as certain instead of an estimate. Always include these',
    );
    expect(text).toContain('คืนทุนแน่นอน; ค่าไฟเป็นศูนย์');
    expect(text).not.toContain('curing or treating illness');
    expect(text).toContain('Never copy customers');
  });

  it('keeps the wellness guidance under health_wellness', () => {
    const text = profileExtractInstructions({
      businessModel: 'service_booking',
      claimPacks: ['health_wellness'],
    });
    expect(text).toContain('It always includes curing or treating illness');
    expect(text).toContain('รักษาโรค');
  });

  it('asks only for the documents own limits when there is nothing to seed', () => {
    expect(profileExtractInstructions(SHOP)).toContain(
      '- guardrails.prohibitedClaims: claims this brand must never make. Add any limits the documents state themselves.',
    );
  });
});
