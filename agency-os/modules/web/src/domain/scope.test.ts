import { resolvePlaybook } from '@agency-os/onboarding/contract';
import { describe, expect, it } from 'vitest';
import { validateScope as validateFor, type ResearchScopeInput } from './scope.js';

const LEGACY = resolvePlaybook({ businessModel: null, claimPacks: [] });
const validateScope = (scope: ResearchScopeInput) => validateFor(scope, LEGACY);

const input = (overrides: Partial<ResearchScopeInput> = {}): ResearchScopeInput => ({
  goals: ['เพิ่มการจอง session ที่บ้าน'],
  audiences: [{ audience: 'b2c', primaryConversion: 'line_add', description: 'คนทำงานที่เครียดสะสม' }],
  currentSiteUrl: null,
  ...overrides,
});

describe('validateScope', () => {
  it('checks a scope with the brief rules (D14)', () => {
    expect(validateScope(input())).toEqual({
      ok: true,
      value: {
        goals: ['เพิ่มการจอง session ที่บ้าน'],
        audiences: [
          { audience: 'b2c', primaryConversion: 'line_add', description: 'คนทำงานที่เครียดสะสม' },
        ],
        currentSiteUrl: null,
        constraints: [],
      },
    });
    expect(
      validateScope(
        input({
          audiences: [{ audience: 'b2c', primaryConversion: 'b2b_quote', description: 'x' }],
        }),
      ),
    ).toMatchObject({ ok: false, error: { details: { reason: 'conversion_audience_mismatch' } } });
  });

  it('names the research scope in its validation messages', () => {
    for (const overrides of [
      { goals: [] },
      { audiences: [] },
      { currentSiteUrl: 'http://brand.example/' },
      { constraints: [''] },
    ]) {
      const result = validateScope(input(overrides));
      expect(result.ok ? '' : result.error.message).toMatch(/^Invalid research scope: /);
    }
  });

  it('refuses a goal segmented by a health condition', () => {
    expect(validateScope(input({ goals: ['Reach people with insomnia'] }))).toMatchObject({
      ok: false,
      error: { details: { reason: 'health_condition_segmentation' } },
    });
  });

  it("follows the brand's playbook for conversions and the health guard", () => {
    const ecommerce = resolvePlaybook({ businessModel: 'ecommerce', claimPacks: [] });
    const shop = input({
      goals: ['Reach people with insomnia'],
      audiences: [{ audience: 'b2c', primaryConversion: 'purchase', description: 'คนซื้อของออนไลน์' }],
    });
    expect(validateFor(shop, ecommerce)).toMatchObject({ ok: true });
    expect(validateScope(shop)).toMatchObject({
      ok: false,
      error: { details: { reason: 'conversion_audience_mismatch' } },
    });
  });
});
