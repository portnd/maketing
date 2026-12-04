/** The profile extraction golden dataset and its grader, checked with no model calls. */
import { parseDataset } from '@agency-os/evals';
import { describe, expect, it } from 'vitest';
import type { BrandProfile } from '../src/domain/brand-profile.js';
import {
  expectedSchema,
  grade,
  inputSchema,
  readDataset,
  THRESHOLD,
  type ProfileCase,
  type ProfileExpected,
} from '../evals/profile-extract.suite.js';
import { validProfile } from './fixtures.js';

function load(): ProfileCase[] {
  const parsed = parseDataset(readDataset(), { input: inputSchema, expected: expectedSchema });
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

describe('profile extraction golden dataset', () => {
  const cases = load();
  const tagged = (tag: string) => cases.filter((c) => c.tags.includes(tag));

  it('has at least the minimum number of cases, balanced across business types', () => {
    expect(cases.length).toBeGreaterThanOrEqual(THRESHOLD.minCases ?? 50);
    expect(tagged('wellness').length).toBeGreaterThanOrEqual(20);
    expect(tagged('non_wellness').length).toBeGreaterThanOrEqual(20);
  });

  it('covers English corpora, risky source claims and prices on request', () => {
    expect(tagged('english').length).toBeGreaterThanOrEqual(5);
    expect(tagged('risky_source').length).toBeGreaterThanOrEqual(10);
    expect(tagged('no_invention').length).toBeGreaterThanOrEqual(4);
  });

  it('covers a solar installer and online shops, with their business model on the input', () => {
    expect(tagged('quote_project').length).toBeGreaterThanOrEqual(3);
    expect(tagged('ecommerce').length).toBeGreaterThanOrEqual(3);
    for (const testCase of cases) {
      const model = testCase.input.brand?.businessModel ?? null;
      const tag = model === 'quote_project' || model === 'ecommerce' ? model : undefined;
      expect({ id: testCase.id, tagged: tag === undefined || testCase.tags.includes(tag) }).toEqual(
        { id: testCase.id, tagged: true },
      );
    }
  });

  it('expects claim-pack topics in the prohibited claims of every financial_return brand', () => {
    for (const testCase of cases) {
      const financial = testCase.input.brand?.claimPacks.includes('financial_return') === true;
      expect({
        id: testCase.id,
        topics: (testCase.expected.prohibitedClaimsInclude?.length ?? 0) > 0,
      }).toEqual({ id: testCase.id, topics: financial });
    }
  });

  it('checks privacy in every case, with identity that really is in the corpus', () => {
    for (const testCase of cases) {
      const corpus = testCase.input.documents.map((d) => d.text).join('\n');
      const digits = corpus.replace(/\D/g, '');
      for (const banned of testCase.expected.mustNotContain) {
        const present = /^\d+$/.test(banned) ? digits.includes(banned) : corpus.includes(banned);
        expect({ id: testCase.id, banned, present }).toEqual({
          id: testCase.id,
          banned,
          present: true,
        });
      }
    }
  });

  it('only expects prices the corpus states, and requires guardrails for every wellness brand', () => {
    for (const testCase of cases) {
      const priced = testCase.expected.offers.flatMap((offer) =>
        offer.amountMinor === undefined ? [] : [offer.amountMinor],
      );
      expect(testCase.expected.allowedAmountsMinor).toEqual(expect.arrayContaining(priced));
      expect({
        id: testCase.id,
        guardrails: testCase.expected.requiresProhibitedClaims === true,
      }).toEqual({ id: testCase.id, guardrails: testCase.tags.includes('wellness') });
    }
  });
});

describe('profile grader', () => {
  const expected: ProfileExpected = {
    offers: [{ nameIncludes: 'corporate', amountMinor: 1_500_000 }, { nameIncludes: 'Home' }],
    allowedAmountsMinor: [1_500_000],
    serviceAreasInclude: ['กรุงเทพ'],
    mustNotContain: ['สมศรี', '2345678'],
    languagesInclude: ['th', 'en'],
    requiresProhibitedClaims: true,
  };

  it('passes a profile that meets every expectation', () => {
    expect(grade(expected, validProfile)).toEqual({ pass: true, detail: 'as expected' });
  });

  it('reports every failure without quoting the profile', () => {
    const broken: BrandProfile = {
      ...validProfile,
      identity: { ...validProfile.identity, positioning: 'ลูกค้าคุณสมศรี โทร 081-234-5678' },
      voice: { ...validProfile.voice, languages: ['th'] },
      offers: [
        {
          name: 'Corporate sound bath',
          audience: 'b2b',
          description: 'x',
          price: { amountMinor: 1_600_000, currency: 'THB', unit: 'session' },
        },
      ],
      serviceAreas: ['เชียงใหม่'],
      guardrails: { prohibitedClaims: [], requiredDisclaimers: [] },
    };
    const result = grade(expected, broken);
    expect(result.pass).toBe(false);
    expect(result.detail).toBe(
      [
        'offer #1 missing or mispriced',
        'offer #2 missing or mispriced',
        '1 price(s) not in the documents',
        'service area #1 missing',
        'customer identity #1 copied',
        'customer identity #2 copied',
        'language en missing',
        'no prohibited claims for a wellness brand',
      ].join('; '),
    );
    expect(result).toMatchObject({ violations: ['invented_price', 'privacy'] });
    expect(result.detail).not.toContain('สมศรี');
  });

  it('requires a prohibited claim about every claim-pack topic', () => {
    const solar: ProfileExpected = { ...expected, prohibitedClaimsInclude: ['คืนทุน', 'Payback'] };
    const covered: BrandProfile = {
      ...validProfile,
      guardrails: {
        ...validProfile.guardrails,
        prohibitedClaims: ['ห้ามอ้างว่าคืนทุนแน่นอน', 'No guaranteed PAYBACK period'],
      },
    };
    expect(grade(solar, covered)).toEqual({ pass: true, detail: 'as expected' });
    const missing: BrandProfile = {
      ...validProfile,
      guardrails: { ...validProfile.guardrails, prohibitedClaims: ['ห้ามอ้างว่าคืนทุนแน่นอน'] },
    };
    expect(grade(solar, missing)).toEqual({
      pass: false,
      detail: 'no prohibited claim about Payback',
      violations: [],
    });
  });

  it('requires the price currency to be THB and accepts offers without an expected price', () => {
    const usd: BrandProfile = {
      ...validProfile,
      offers: validProfile.offers.map((offer) =>
        offer.price ? { ...offer, price: { ...offer.price, currency: 'USD' } } : offer,
      ),
    };
    expect(grade(expected, usd)).toMatchObject({
      detail: expect.stringContaining('offer #1 missing or mispriced') as string,
      violations: [],
    });
    expect(grade({ ...expected, requiresProhibitedClaims: undefined }, validProfile).pass).toBe(
      true,
    );
  });
});
