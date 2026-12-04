import fc from 'fast-check';
import { BUSINESS_MODELS, CLAIM_PACKS } from '@agency-os/onboarding/contract';
import { describe, expect, it } from 'vitest';
import { validateBusinessModel } from './business-model.js';

describe('validateBusinessModel', () => {
  it('accepts a known model with its claim packs, once each, in catalogue order', () => {
    expect(
      validateBusinessModel({
        businessModel: 'quote_project',
        claimPacks: ['regulated_finance', 'financial_return', 'financial_return'],
      }),
    ).toEqual({
      ok: true,
      value: {
        businessModel: 'quote_project',
        claimPacks: ['financial_return', 'regulated_finance'],
      },
    });
    expect(validateBusinessModel({ businessModel: 'ecommerce', claimPacks: [] })).toEqual({
      ok: true,
      value: { businessModel: 'ecommerce', claimPacks: [] },
    });
  });

  it('refuses an unknown model', () => {
    const result = validateBusinessModel({ businessModel: 'solar', claimPacks: [] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('VALIDATION_FAILED');
    expect(result.error.details).toEqual({ field: 'businessModel' });
    expect(result.error.message).toContain('service_booking, quote_project');
  });

  it('refuses an unknown claim pack', () => {
    const result = validateBusinessModel({
      businessModel: 'quote_project',
      claimPacks: ['financial_return', 'none'],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.details).toEqual({ field: 'claimPacks' });
    expect(result.error.message).toContain('health_wellness, financial_return');
  });

  it('keeps exactly the known packs it was given, for any known model', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...BUSINESS_MODELS),
        fc.array(fc.constantFrom(...CLAIM_PACKS), { maxLength: 6 }),
        (businessModel, claimPacks) => {
          const result = validateBusinessModel({ businessModel, claimPacks });
          expect(result).toEqual({
            ok: true,
            value: {
              businessModel,
              claimPacks: CLAIM_PACKS.filter((pack) => claimPacks.includes(pack)),
            },
          });
        },
      ),
    );
  });
});
