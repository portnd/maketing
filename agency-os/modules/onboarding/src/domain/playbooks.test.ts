import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ENGINES } from './engines.js';
import {
  appliesHealthGuard,
  AUDIENCES,
  BUSINESS_MODEL_LABELS,
  BUSINESS_MODELS,
  CLAIM_PACK_LABELS,
  CLAIM_PACK_SEEDS,
  CLAIM_PACKS,
  CONVERSION_LABELS,
  CONVERSIONS,
  CONVERSIONS_BY_AUDIENCE,
  conversionFits,
  conversionsFor,
  LEAD_CONVERSIONS,
  LEGACY_PLAYBOOK,
  parseBusinessModel,
  playbookGuide,
  PLAYBOOKS,
  prohibitedClaimSeeds,
  resolvePlaybook,
  REVIEW_REQUEST_TRIGGERS,
} from './playbooks.js';

const thai = /[฀-๿]/;

describe('closed lists', () => {
  it('match the database CHECK lists exactly', () => {
    expect(BUSINESS_MODELS).toEqual([
      'service_booking',
      'quote_project',
      'b2b_sales',
      'ecommerce',
      'local_retail',
      'lead_gen',
    ]);
    expect(CLAIM_PACKS).toEqual(['health_wellness', 'financial_return', 'regulated_finance']);
    expect(CONVERSIONS).toEqual([
      'line_add',
      'booking_request',
      'quote_request',
      'b2b_quote',
      'phone_call',
      'form_lead',
      'purchase',
      'awareness',
    ]);
    expect(LEAD_CONVERSIONS).toEqual(CONVERSIONS.filter((c) => c !== 'awareness'));
  });

  it('keep the per-audience union the personas CHECK enforces', () => {
    expect(CONVERSIONS_BY_AUDIENCE).toEqual({
      b2c: ['line_add', 'booking_request', 'quote_request', 'phone_call', 'form_lead', 'purchase'],
      b2b: ['b2b_quote', 'line_add', 'phone_call', 'form_lead'],
    });
  });

  it('labels every model, pack and conversion in Thai', () => {
    for (const model of BUSINESS_MODELS) expect(BUSINESS_MODEL_LABELS[model]).toMatch(thai);
    for (const pack of CLAIM_PACKS) expect(CLAIM_PACK_LABELS[pack]).toMatch(thai);
    for (const conversion of CONVERSIONS) expect(CONVERSION_LABELS[conversion]).toMatch(thai);
  });

  it('seeds every pack with Thai and English claims, each once', () => {
    for (const pack of CLAIM_PACKS) {
      const seeds = CLAIM_PACK_SEEDS[pack];
      expect(seeds.some((seed) => thai.test(seed))).toBe(true);
      expect(seeds.some((seed) => /^[a-z -]+$/.test(seed))).toBe(true);
      expect(new Set(seeds).size).toBe(seeds.length);
    }
    expect(CLAIM_PACK_SEEDS.financial_return).toEqual(
      expect.arrayContaining(['คืนทุนแน่นอน', 'ค่าไฟเป็นศูนย์', 'การันตีผลตอบแทน']),
    );
  });
});

describe('playbooks', () => {
  it('has one playbook per model, keyed by its own model', () => {
    expect(Object.keys(PLAYBOOKS)).toEqual([...BUSINESS_MODELS]);
    for (const model of BUSINESS_MODELS) expect(PLAYBOOKS[model].model).toBe(model);
  });

  it('only uses conversions the audience can convert by, each once, with a fitting default', () => {
    for (const playbook of [...Object.values(PLAYBOOKS), LEGACY_PLAYBOOK]) {
      for (const audience of AUDIENCES) {
        const conversions = playbook.conversionsByAudience[audience];
        expect(new Set(conversions).size).toBe(conversions.length);
        for (const conversion of conversions) {
          expect(CONVERSIONS_BY_AUDIENCE[audience]).toContain(conversion);
        }
        const fallback = playbook.defaultConversion[audience];
        expect(
          fallback === undefined ? conversions.length === 0 : conversions.includes(fallback),
        ).toBe(true);
      }
    }
  });

  it('gives a CTA in Thai for every conversion it uses, and a channel mix per audience', () => {
    for (const playbook of Object.values(PLAYBOOKS)) {
      for (const audience of AUDIENCES) {
        for (const conversion of playbook.conversionsByAudience[audience]) {
          expect(playbook.ctaWording[conversion]).toMatch(thai);
        }
        expect(playbook.channelMix[audience].length).toBeGreaterThan(0);
      }
    }
  });

  it('orders known engines once each, brand brain first and research early', () => {
    for (const playbook of Object.values(PLAYBOOKS)) {
      const order = playbook.engineOrder;
      expect(new Set(order).size).toBe(order.length);
      for (const engine of order) expect(ENGINES).toContain(engine);
      expect(order[0]).toBe('brand_brain');
      expect(order.indexOf('research')).toBeLessThanOrEqual(2);
      expect(order.indexOf('research')).toBeGreaterThan(0);
    }
  });

  it('runs a solar installer on quotes, site surveys and the pipeline', () => {
    const solar = PLAYBOOKS.quote_project;
    expect(solar.defaultConversion).toEqual({ b2c: 'quote_request', b2b: 'b2b_quote' });
    expect(solar.conversionsByAudience.b2c).toEqual([
      'quote_request',
      'line_add',
      'phone_call',
      'form_lead',
    ]);
    expect(solar.engineOrder).toContain('pipeline');
    expect(solar.engineOrder).not.toContain('booking');
    expect(solar.ctaWording.quote_request).toContain('สำรวจหน้างาน');
  });

  it('serves no consumers in B2B sales and sells online in ecommerce', () => {
    expect(PLAYBOOKS.b2b_sales.conversionsByAudience.b2c).toEqual([]);
    expect(PLAYBOOKS.b2b_sales.channelMix.b2c).toBe('not served by this business model');
    expect(PLAYBOOKS.ecommerce.defaultConversion.b2c).toBe('purchase');
  });

  it('asks for reviews after a completed booking or a won deal, by hand for everyone else', () => {
    expect(REVIEW_REQUEST_TRIGGERS).toEqual(['booking_completed', 'deal_won']);
    expect(
      Object.fromEntries(BUSINESS_MODELS.map((m) => [m, PLAYBOOKS[m].reviewRequestTriggers])),
    ).toEqual({
      service_booking: ['booking_completed'],
      quote_project: ['deal_won'],
      b2b_sales: ['deal_won'],
      ecommerce: [],
      local_retail: [],
      lead_gen: [],
    });
    // A brand without a business model keeps the booking business it was built for.
    expect(resolvePlaybook({ businessModel: null, claimPacks: [] }).reviewRequestTriggers).toEqual([
      'booking_completed',
    ]);
  });
});

describe('resolvePlaybook', () => {
  it('keeps the behaviour from before playbooks for a brand without a business model', () => {
    const resolved = resolvePlaybook({ businessModel: null, claimPacks: [] });
    expect(resolved.legacy).toBe(true);
    expect(resolved.model).toBe('service_booking');
    expect(resolved.conversionsByAudience).toEqual({
      b2c: ['line_add', 'booking_request'],
      b2b: ['b2b_quote'],
    });
    expect(resolved.defaultConversion).toEqual({ b2c: 'booking_request', b2b: 'b2b_quote' });
    expect(resolved.contentGoals).toEqual([
      'line_add',
      'booking_request',
      'b2b_quote',
      'awareness',
    ]);
    expect(resolved.engineOrder).toEqual(ENGINES);
    expect(resolved.suggestedClaimPacks).toEqual(['health_wellness']);
    expect(resolved.claimPacks).toEqual(['health_wellness']);
    expect(appliesHealthGuard(resolved)).toBe(true);
  });

  it('adds health_wellness to a legacy brand once, in catalogue order', () => {
    const resolved = resolvePlaybook({
      businessModel: null,
      claimPacks: ['regulated_finance', 'health_wellness'],
    });
    expect(resolved.claimPacks).toEqual(['health_wellness', 'regulated_finance']);
  });

  it('uses the model playbook and exactly the stored packs once a model is set', () => {
    const resolved = resolvePlaybook({
      businessModel: 'quote_project',
      claimPacks: ['financial_return'],
    });
    expect(resolved.legacy).toBe(false);
    expect(resolved.model).toBe('quote_project');
    expect(resolved.engineOrder).toEqual(PLAYBOOKS.quote_project.engineOrder);
    expect(resolved.claimPacks).toEqual(['financial_return']);
    expect(appliesHealthGuard(resolved)).toBe(false);
    expect(resolved.contentGoals).toEqual([
      'quote_request',
      'line_add',
      'phone_call',
      'form_lead',
      'b2b_quote',
      'awareness',
    ]);
    expect(
      resolvePlaybook({ businessModel: 'service_booking', claimPacks: [] }).claimPacks,
    ).toEqual([]);
  });

  it('always ends the content goals with awareness and lists every lead conversion once', () => {
    fc.assert(
      fc.property(
        fc.option(fc.constantFrom(...BUSINESS_MODELS), { nil: null }),
        fc.subarray([...CLAIM_PACKS]),
        (businessModel, claimPacks) => {
          const resolved = resolvePlaybook({ businessModel, claimPacks });
          expect(resolved.contentGoals.at(-1)).toBe('awareness');
          expect(new Set(resolved.contentGoals).size).toBe(resolved.contentGoals.length);
          for (const audience of AUDIENCES) {
            for (const conversion of resolved.conversionsByAudience[audience]) {
              expect(resolved.contentGoals).toContain(conversion);
            }
          }
          expect(resolved.claimPacks).toEqual(
            CLAIM_PACKS.filter((pack) => resolved.claimPacks.includes(pack)),
          );
          expect(appliesHealthGuard(resolved)).toBe(
            businessModel === null || claimPacks.includes('health_wellness'),
          );
        },
      ),
    );
  });
});

describe('conversion rules', () => {
  const solar = resolvePlaybook({ businessModel: 'quote_project', claimPacks: [] });
  const legacy = resolvePlaybook({ businessModel: null, claimPacks: [] });

  it('lists the conversions of an audience', () => {
    expect(conversionsFor(legacy, 'b2b')).toEqual(['b2b_quote']);
    expect(conversionsFor(PLAYBOOKS.b2b_sales, 'b2c')).toEqual([]);
  });

  it('accepts only conversions the playbook allows for the audience', () => {
    expect(conversionFits(solar, 'b2c', 'quote_request')).toBe(true);
    expect(conversionFits(solar, 'b2c', 'booking_request')).toBe(false);
    expect(conversionFits(solar, 'b2c', 'b2b_quote')).toBe(false);
    expect(conversionFits(legacy, 'b2c', 'quote_request')).toBe(false);
    expect(conversionFits(legacy, 'b2c', 'line_add')).toBe(true);
    expect(conversionFits(solar, 'b2b', 'awareness')).toBe(false);
  });
});

describe('prohibitedClaimSeeds', () => {
  it('lists the model seeds, then each pack, each once', () => {
    const seeds = prohibitedClaimSeeds(
      resolvePlaybook({ businessModel: 'quote_project', claimPacks: ['financial_return'] }),
    );
    expect(seeds).toEqual([
      ...PLAYBOOKS.quote_project.prohibitedClaimSeeds,
      ...CLAIM_PACK_SEEDS.financial_return,
    ]);
    expect(
      prohibitedClaimSeeds({
        prohibitedClaimSeeds: ['x', 'risk-free'],
        claimPacks: ['regulated_finance'],
      }),
    ).toEqual([
      'x',
      'risk-free',
      ...CLAIM_PACK_SEEDS.regulated_finance.filter((seed) => seed !== 'risk-free'),
    ]);
  });

  it('has nothing to seed for a model without seeds or packs', () => {
    expect(
      prohibitedClaimSeeds(resolvePlaybook({ businessModel: 'ecommerce', claimPacks: [] })),
    ).toEqual([]);
  });
});

describe('parseBusinessModel', () => {
  it('reads known models and refuses anything else', () => {
    expect(parseBusinessModel('quote_project')).toBe('quote_project');
    expect(parseBusinessModel('Quote_Project')).toBeUndefined();
    expect(parseBusinessModel('')).toBeUndefined();
    expect(parseBusinessModel('awareness')).toBeUndefined();
  });
});

describe('playbookGuide', () => {
  const guide = playbookGuide();

  it('explains the legacy fallback and every model with its CTA wording and channels', () => {
    expect(guide).toContain('businessModel null keeps the original playbook');
    for (const model of BUSINESS_MODELS) expect(guide).toContain(`- ${model}:`);
    expect(guide).toContain(
      '  - b2c: converts by quote_request ("นัดสำรวจหน้างานฟรี แล้วรับใบเสนอราคา")',
    );
    expect(guide).toContain('  - b2c: not served by this business model');
    expect(guide).toContain('; channels: Instagram, TikTok, Facebook, LINE and the online shop');
  });

  it('states every claim pack rule, including estimate framing for financial returns', () => {
    for (const pack of CLAIM_PACKS) expect(guide).toContain(`${pack} = `);
    expect(guide).toContain(
      'never guaranteed payback, a zero electricity bill or a guaranteed buyback',
    );
  });

  it('never prints a missing value', () => {
    expect(guide).not.toContain('undefined');
  });

  it('falls back to the conversion label when a playbook has no CTA wording for it', () => {
    const bare = { ...PLAYBOOKS, ecommerce: { ...PLAYBOOKS.ecommerce, ctaWording: {} } };
    expect(playbookGuide(bare)).toContain(
      'converts by purchase ("สั่งซื้อ"), line_add ("เพิ่มเพื่อน LINE")',
    );
  });
});
