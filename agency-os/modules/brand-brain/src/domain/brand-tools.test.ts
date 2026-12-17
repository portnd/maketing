import { describe, expect, it } from 'vitest';
import { validateBrandTools } from './brand-tools.js';

describe('validateBrandTools', () => {
  it('keeps each tool once, in catalogue order', () => {
    expect(validateBrandTools(['ads', 'booking', 'ads'])).toEqual({
      ok: true,
      value: ['booking', 'ads'],
    });
    expect(validateBrandTools([])).toEqual({ ok: true, value: [] });
  });

  it('refuses a name off the list', () => {
    const refused = validateBrandTools(['booking', 'Ads']);
    expect(refused).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'tools' } },
    });
  });
});
