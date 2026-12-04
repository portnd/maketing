import { describe, expect, it } from 'vitest';
import { playbookView } from '../src/tools.js';

describe('playbookView', () => {
  it("shows a solar installer's playbook with its financial claim seeds", () => {
    const view = playbookView({ businessModel: 'quote_project', claimPacks: ['financial_return'] });
    expect(view).toMatchObject({
      model: 'quote_project',
      legacy: false,
      claimPacks: ['financial_return'],
      defaultConversion: { b2c: 'quote_request', b2b: 'b2b_quote' },
      contentGoals: [
        'quote_request',
        'line_add',
        'phone_call',
        'form_lead',
        'b2b_quote',
        'awareness',
      ],
    });
    expect(view.prohibitedClaimSeeds).toEqual(expect.arrayContaining(['คืนทุนแน่นอน', 'ค่าไฟเป็นศูนย์']));
    expect(view.ctaWording.quote_request).toContain('สำรวจหน้างาน');
    expect(view.engineOrder).not.toContain('booking');
  });

  it('answers null for an audience the model does not serve', () => {
    const view = playbookView({ businessModel: 'b2b_sales', claimPacks: [] });
    expect(view.defaultConversion).toEqual({ b2c: null, b2b: 'b2b_quote' });
    expect(view.conversionsByAudience.b2c).toEqual([]);
    expect(view.prohibitedClaimSeeds).toEqual([]);
  });
});
