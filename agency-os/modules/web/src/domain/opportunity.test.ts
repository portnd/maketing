import type { TenantId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BriefAudience } from './brief.js';
import type { ResearchProgramId, OpportunityId } from './common.js';
import { withPlannerVolumes, type KeywordView } from './keyword.js';
import {
  INTENT_FIT,
  prepareOpportunity,
  rankOpportunities,
  scoreOpportunity,
  type Opportunity,
  type OpportunityInput,
  type PersonaFact,
  type RankedOpportunity,
} from './opportunity.js';

const NOW = new Date('2026-12-03T03:00:00Z');
const K1 = '0190a000-0000-7000-8000-0000000000b1';
const K2 = '0190a000-0000-7000-8000-0000000000b2';
const P1 = '0190a000-0000-7000-8000-0000000000d1';
const E1 = '0190a000-0000-7000-8000-0000000000e1';
const context = {
  id: '0190a000-0000-7000-8000-0000000000f1' as OpportunityId,
  tenantId: '0190a000-0000-7000-8000-000000000002' as TenantId,
  programId: '0190a000-0000-7000-8000-000000000001' as ResearchProgramId,
  recordedBy: { type: 'agent' as const, id: 'claude-chat:u-1' },
  now: NOW,
};

const input = (overrides: Partial<OpportunityInput> = {}): OpportunityInput => ({
  title: ' Sound bath สำหรับองค์กร ราคาเท่าไหร่ ',
  cluster: 'Corporate',
  intent: 'commercial',
  audience: 'b2b',
  format: 'article',
  angle: 'ราคาแบบแพ็กเกจต่อทีม',
  keywordIds: [K1, K2.toUpperCase(), K1],
  personaIds: [P1],
  evidenceIds: [E1],
  ...overrides,
});

function opportunity(overrides: Partial<OpportunityInput> = {}): Opportunity {
  const result = prepareOpportunity(input(overrides), context);
  if (!result.ok) throw result.error;
  return result.value;
}

const reasonOf = (result: ReturnType<typeof prepareOpportunity>) =>
  result.ok ? undefined : result.error.details?.['field'];

describe('prepareOpportunity', () => {
  it('keeps an active topic with its links, ids canonical and once', () => {
    expect(opportunity()).toEqual({
      id: context.id,
      tenantId: context.tenantId,
      programId: context.programId,
      recordedBy: context.recordedBy,
      title: 'Sound bath สำหรับองค์กร ราคาเท่าไหร่',
      cluster: 'corporate',
      intent: 'commercial',
      audience: 'b2b',
      format: 'article',
      angle: 'ราคาแบบแพ็กเกจต่อทีม',
      status: 'active',
      exclusionReason: null,
      alternativeAngle: null,
      keywordIds: [K1, K2],
      personaIds: [P1],
      evidenceIds: [E1],
      contentItemId: null,
      sentAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
  });

  it('excludes a topic that names a health condition, keeping a safe angle', () => {
    expect(
      opportunity({
        title: 'ซาวด์บาธช่วยนอนไม่หลับ',
        exclude: { reason: 'off_brand', alternativeAngle: 'พักผ่อนอย่างลึกหลังวันทำงาน' },
      }),
    ).toMatchObject({
      status: 'excluded',
      exclusionReason: 'health_condition',
      alternativeAngle: 'พักผ่อนอย่างลึกหลังวันทำงาน',
    });
    expect(opportunity({ angle: 'for people with depression' })).toMatchObject({
      exclusionReason: 'health_condition',
      alternativeAngle: null,
    });
  });

  it('excludes a topic the chat marks as needing a forbidden claim', () => {
    expect(
      opportunity({ exclude: { reason: 'forbidden_claim', alternativeAngle: ' ' } }),
    ).toMatchObject({
      status: 'excluded',
      exclusionReason: 'forbidden_claim',
      alternativeAngle: null,
    });
  });

  it('keeps optional fields empty', () => {
    expect(
      opportunity({ format: null, angle: '  ', personaIds: undefined, exclude: null }),
    ).toMatchObject({ format: null, angle: null, personaIds: [] });
  });

  it.each([
    ['a blank title', { title: '' }, 'title'],
    ['a blank cluster', { cluster: ' ' }, 'cluster'],
    ['an unknown intent', { intent: 'x' }, 'intent'],
    ['an unknown audience', { audience: 'b2g' }, 'audience'],
    ['an unknown format', { format: 'podcast' }, 'format'],
    ['a long angle', { angle: 'a'.repeat(301) }, 'angle'],
    ['no keywords', { keywordIds: [] }, 'keywordIds'],
    ['a malformed keyword id', { keywordIds: ['k'] }, 'keywordIds'],
    [
      'six personas',
      {
        personaIds: Array.from(
          { length: 6 },
          (_, i) => `0190a000-0000-7000-8000-00000000010${String(i)}`,
        ),
      },
      'personaIds',
    ],
    ['no evidence', { evidenceIds: [] }, 'evidenceIds'],
    ['a chosen health exclusion', { exclude: { reason: 'health_condition' } }, 'exclude'],
    [
      'a long alternative',
      { exclude: { reason: 'off_brand', alternativeAngle: 'a'.repeat(301) } },
      'alternativeAngle',
    ],
  ])('refuses %s', (_name, overrides, field) => {
    expect(
      reasonOf(prepareOpportunity(input(overrides as Partial<OpportunityInput>), context)),
    ).toBe(field);
  });
});

const keyword = (
  impressions: number | null,
  position: number | null,
  volume: [number, number] | null = null,
): KeywordView => ({
  id: K1 as KeywordView['id'],
  tenantId: context.tenantId,
  programId: context.programId,
  query: 'q',
  language: 'th',
  intent: 'commercial',
  cluster: 'corporate',
  source: 'search_console',
  volume: volume === null ? null : { min: volume[0], max: volume[1], source: 'chat_recorded' },
  evidenceId: E1,
  mentionsHealth: false,
  recordedBy: context.recordedBy,
  createdAt: NOW,
  updatedAt: NOW,
  ranking: impressions === null || position === null ? null : { position, clicks: 0, impressions },
  plannerExport: null,
});

const B2B: readonly BriefAudience[] = [
  { audience: 'b2b', primaryConversion: 'b2b_quote', description: 'HR' },
];
const confirmed: PersonaFact = { id: P1, audience: 'b2b', status: 'confirmed' };

describe('scoreOpportunity', () => {
  it('multiplies demand, gap, intent fit and persona fit', () => {
    const scoring = scoreOpportunity(opportunity(), {
      keywords: [keyword(30, 14), keyword(null, null, [100, 1000])],
      competitorKeys: new Set(['corporate']),
      audiences: B2B,
      personas: [confirmed],
    });
    expect(scoring).toEqual({
      demand: 3,
      gap: 3,
      intentFit: 2,
      personaFit: 3,
      score: 54,
      demandSignal: 580,
      bestPosition: 14,
      competitorsCover: true,
    });
  });

  it('scores a brand with no site once a person’s Planner export gives its keywords demand', () => {
    const noSite = [keyword(null, null)];
    const inputs = {
      competitorKeys: new Set<string>(),
      audiences: B2B,
      personas: [confirmed],
    };
    expect(scoreOpportunity(opportunity(), { ...inputs, keywords: noSite })).toMatchObject({
      demand: 0,
      score: 0,
    });
    const withPlanner = withPlannerVolumes(noSite, [
      {
        query: 'q',
        shown: '10 – 100',
        min: 10,
        max: 100,
        exportId: P1,
        evidenceId: E1,
        label: 'Seed keywords',
        exportedOn: '2026-12-01',
        periodFrom: '2025-12-01',
        periodTo: '2026-11-30',
      },
    ]);
    // 10 – 100 scores by its midpoint, 55 a month: demand 2, the formula unchanged.
    expect(scoreOpportunity(opportunity(), { ...inputs, keywords: withPlanner })).toMatchObject({
      demand: 2,
      demandSignal: 55,
      gap: 2,
      intentFit: 2,
      personaFit: 3,
      score: 24,
    });
  });

  it.each([
    [0, 0],
    [1, 1],
    [49, 1],
    [50, 2],
    [499, 2],
    [500, 3],
  ])('rates a demand signal of %i as %i', (impressions, demand) => {
    const scoring = scoreOpportunity(opportunity(), {
      keywords: [keyword(impressions, 30)],
      competitorKeys: new Set(),
      audiences: B2B,
      personas: [confirmed],
    });
    expect(scoring.demand).toBe(demand);
  });

  it.each([
    [2, false, 0],
    [3, false, 0],
    [7, false, 1],
    [10, true, 2],
    [11, false, 2],
    [null, false, 2],
    [null, true, 3],
  ])('rates position %s (competitors %s) as gap %i', (position, covered, gap) => {
    const scoring = scoreOpportunity(opportunity(), {
      keywords: [keyword(position === null ? null : 10, position)],
      competitorKeys: new Set(covered ? ['corporate'] : []),
      audiences: B2B,
      personas: [confirmed],
    });
    expect(scoring.gap).toBe(gap);
  });

  it('fits intent to the targeted audience only', () => {
    const base = {
      keywords: [keyword(100, 30)],
      competitorKeys: new Set<string>(),
      personas: [confirmed],
    };
    expect(INTENT_FIT).toEqual({
      transactional: 3,
      local: 3,
      commercial: 2,
      informational: 1,
      navigational: 0,
    });
    expect(
      scoreOpportunity(opportunity({ intent: 'local' }), { ...base, audiences: B2B }).intentFit,
    ).toBe(3);
    expect(scoreOpportunity(opportunity(), { ...base, audiences: null }).intentFit).toBe(0);
    expect(
      scoreOpportunity(opportunity({ audience: 'b2c' }), { ...base, audiences: B2B }).intentFit,
    ).toBe(0);
  });

  it('fits personas of the same audience by their status', () => {
    const base = {
      keywords: [keyword(100, 30)],
      competitorKeys: new Set<string>(),
      audiences: B2B,
    };
    const fit = (personas: PersonaFact[]) =>
      scoreOpportunity(opportunity(), { ...base, personas }).personaFit;
    expect(fit([])).toBe(0);
    expect(fit([{ ...confirmed, audience: 'b2c' }])).toBe(0);
    expect(fit([{ ...confirmed, status: 'draft' }])).toBe(1);
    expect(fit([{ ...confirmed, status: 'pending_confirmation' }])).toBe(1);
    expect(
      fit([
        { ...confirmed, status: 'stale' },
        { ...confirmed, status: 'retired' },
      ]),
    ).toBe(2);
    expect(fit([{ ...confirmed, status: 'rejected' }, confirmed])).toBe(3);
  });

  it('scores an excluded topic 0 but keeps its factors', () => {
    const scoring = scoreOpportunity(opportunity({ title: 'insomnia sound bath' }), {
      keywords: [keyword(600, 30)],
      competitorKeys: new Set(),
      audiences: B2B,
      personas: [confirmed],
    });
    expect(scoring).toMatchObject({ demand: 3, score: 0 });
  });

  it('always scores within 0–81, as the product of four 0–3 factors', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            impressions: fc.option(fc.integer({ min: 0, max: 10_000 }), { nil: null }),
            position: fc.option(fc.double({ min: 1, max: 100, noNaN: true }), { nil: null }),
          }),
          { maxLength: 5 },
        ),
        fc.constantFrom('informational', 'commercial', 'transactional', 'navigational', 'local'),
        fc.boolean(),
        (rows, intent, covered) => {
          const scoring = scoreOpportunity(opportunity({ intent }), {
            keywords: rows.map((row) => keyword(row.impressions, row.position)),
            competitorKeys: new Set(covered ? ['corporate'] : []),
            audiences: B2B,
            personas: [confirmed],
          });
          for (const factor of [
            scoring.demand,
            scoring.gap,
            scoring.intentFit,
            scoring.personaFit,
          ]) {
            expect(factor).toBeGreaterThanOrEqual(0);
            expect(factor).toBeLessThanOrEqual(3);
          }
          expect(scoring.score).toBe(
            scoring.demand * scoring.gap * scoring.intentFit * scoring.personaFit,
          );
        },
      ),
    );
  });
});

describe('rankOpportunities', () => {
  const ranked = (
    title: string,
    score: number,
    demand: number,
    excluded = false,
  ): RankedOpportunity => ({
    ...opportunity({ title }),
    status: excluded ? 'excluded' : 'active',
    scoring: {
      demand,
      gap: 1,
      intentFit: 1,
      personaFit: 1,
      score,
      demandSignal: 0,
      bestPosition: null,
      competitorsCover: false,
    },
  });

  it('ranks by score, then demand, then title, with excluded topics last', () => {
    expect(
      rankOpportunities([
        ranked('z', 0, 3, true),
        ranked('b', 12, 2),
        ranked('a', 12, 2),
        ranked('c', 12, 3),
        ranked('d', 27, 1),
      ]).map((row) => row.title),
    ).toEqual(['d', 'c', 'a', 'b', 'z']);
  });
});
