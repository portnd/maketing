import { resolvePlaybook } from '@agency-os/onboarding/contract';
import { describe, expect, it } from 'vitest';
import {
  baselineRange,
  baselineWindow,
  validateBrief as validateFor,
  type LaunchBriefInput,
} from './brief.js';

const LEGACY = resolvePlaybook({ businessModel: null, claimPacks: [] });
const SOLAR = resolvePlaybook({ businessModel: 'quote_project', claimPacks: ['financial_return'] });
/** The brief checked on the legacy playbook (a brand without a business model). */
const validateBrief = (brief: LaunchBriefInput) => validateFor(brief, LEGACY);

const input = (overrides: Partial<LaunchBriefInput> = {}): LaunchBriefInput => ({
  goals: ['  เพิ่มการจอง session ที่บ้าน ', 'ได้ลูกค้าองค์กรมากขึ้น'],
  audiences: [
    {
      audience: 'b2c',
      primaryConversion: 'booking_request',
      description: 'คนทำงานในกรุงเทพฯ ที่เครียดสะสมและอยากพักผ่อน',
    },
    { audience: 'b2b', primaryConversion: 'b2b_quote', description: 'ฝ่าย HR ที่จัดกิจกรรม wellbeing' },
  ],
  currentSiteUrl: 'https://brand.example/#top',
  constraints: ['ห้ามอ้างผลทางการแพทย์'],
  ...overrides,
});

const reasonOf = (result: ReturnType<typeof validateBrief>) =>
  result.ok ? undefined : (result.error.details?.['reason'] ?? result.error.details?.['field']);

describe('validateBrief', () => {
  it('cleans the goals, keeps the audiences with their conversion and drops the fragment', () => {
    const result = validateBrief(input());
    expect(result).toEqual({
      ok: true,
      value: {
        goals: ['เพิ่มการจอง session ที่บ้าน', 'ได้ลูกค้าองค์กรมากขึ้น'],
        audiences: [
          {
            audience: 'b2c',
            primaryConversion: 'booking_request',
            description: 'คนทำงานในกรุงเทพฯ ที่เครียดสะสมและอยากพักผ่อน',
          },
          {
            audience: 'b2b',
            primaryConversion: 'b2b_quote',
            description: 'ฝ่าย HR ที่จัดกิจกรรม wellbeing',
          },
        ],
        currentSiteUrl: 'https://brand.example/',
        constraints: ['ห้ามอ้างผลทางการแพทย์'],
      },
    });
  });

  it('accepts a brief without a current site or constraints', () => {
    const result = validateBrief(input({ currentSiteUrl: null, constraints: undefined }));
    expect(result).toMatchObject({ ok: true, value: { currentSiteUrl: null, constraints: [] } });
    expect(validateBrief(input({ currentSiteUrl: undefined }))).toMatchObject({
      ok: true,
      value: { currentSiteUrl: null },
    });
  });

  it('keeps duplicate goals once', () => {
    expect(validateBrief(input({ goals: ['A', ' A ', 'B'] }))).toMatchObject({
      ok: true,
      value: { goals: ['A', 'B'] },
    });
  });

  it.each([
    ['no goals', { goals: [] }, 'goals'],
    ['four goals', { goals: ['a', 'b', 'c', 'd'] }, 'goals'],
    ['a blank goal', { goals: ['  '] }, 'goals'],
    ['a long goal', { goals: ['x'.repeat(201)] }, 'goals'],
    ['no audiences', { audiences: [] }, 'audiences'],
    [
      'an unknown audience',
      { audiences: [{ audience: 'b2g', primaryConversion: 'b2b_quote', description: 'x' }] },
      'audiences',
    ],
    [
      'the same audience twice',
      {
        audiences: [
          { audience: 'b2c', primaryConversion: 'line_add', description: 'x' },
          { audience: 'b2c', primaryConversion: 'booking_request', description: 'y' },
        ],
      },
      'audiences',
    ],
    [
      'a blank description',
      { audiences: [{ audience: 'b2c', primaryConversion: 'line_add', description: ' ' }] },
      'audiences',
    ],
    ['an http site', { currentSiteUrl: 'http://brand.example/' }, 'currentSiteUrl'],
    [
      'eleven constraints',
      { constraints: Array.from({ length: 11 }, (_, i) => `c${String(i)}`) },
      'constraints',
    ],
  ])('refuses %s', (_name, overrides, field) => {
    expect(reasonOf(validateBrief(input(overrides as Partial<LaunchBriefInput>)))).toBe(field);
  });

  it.each([
    ['b2c', 'b2b_quote'],
    ['b2b', 'booking_request'],
    ['b2b', 'awareness'],
  ])('refuses a %s audience measured by %s (D14)', (audience, primaryConversion) => {
    const result = validateBrief(
      input({ audiences: [{ audience, primaryConversion, description: 'x' }] }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'conversion_audience_mismatch', audience } },
    });
  });

  it('refuses an audience or goal segmented by a health condition', () => {
    const result = validateBrief(
      input({
        audiences: [{ audience: 'b2c', primaryConversion: 'line_add', description: 'คนที่นอนไม่หลับ' }],
      }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: {
        details: { reason: 'health_condition_segmentation', fields: ['audiences.b2c'] },
      },
    });
    expect(reasonOf(validateBrief(input({ goals: ['Reach people with insomnia'] })))).toBe(
      'health_condition_segmentation',
    );
  });

  it("keeps the legacy playbook's conflict message and allowed list", () => {
    const result = validateBrief(
      input({
        audiences: [{ audience: 'b2c', primaryConversion: 'quote_request', description: 'x' }],
      }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: {
        message: 'A b2c audience converts by line_add or booking_request',
        details: { allowed: ['line_add', 'booking_request'] },
      },
    });
  });

  it("measures each audience by a conversion the brand's playbook allows (ADR 0049)", () => {
    const solar = input({
      goals: ['ได้ลูกค้าติดโซลาร์บ้านเพิ่ม'],
      audiences: [
        { audience: 'b2c', primaryConversion: 'quote_request', description: 'เจ้าของบ้านในลำปาง' },
        { audience: 'b2b', primaryConversion: 'phone_call', description: 'โรงงานที่ค่าไฟสูง' },
      ],
    });
    expect(validateFor(solar, SOLAR)).toMatchObject({ ok: true });
    expect(
      validateFor(
        input({
          audiences: [{ audience: 'b2c', primaryConversion: 'booking_request', description: 'x' }],
        }),
        SOLAR,
      ),
    ).toMatchObject({
      ok: false,
      error: {
        code: 'CONFLICT',
        details: {
          reason: 'conversion_audience_mismatch',
          allowed: ['quote_request', 'line_add', 'phone_call', 'form_lead'],
        },
      },
    });
  });

  it('refuses an audience the business model does not serve', () => {
    const b2b = resolvePlaybook({ businessModel: 'b2b_sales', claimPacks: [] });
    expect(
      validateFor(
        input({
          audiences: [{ audience: 'b2c', primaryConversion: 'form_lead', description: 'x' }],
        }),
        b2b,
      ),
    ).toMatchObject({
      ok: false,
      error: {
        message: "The brand's business model serves no b2c audience",
        details: { reason: 'conversion_audience_mismatch', allowed: [] },
      },
    });
  });

  it('checks health segmentation only with the health_wellness claim pack', () => {
    const health = input({
      goals: ['Reach people with insomnia'],
      audiences: [
        { audience: 'b2c', primaryConversion: 'quote_request', description: 'คนที่นอนไม่หลับ' },
      ],
    });
    expect(validateFor(health, SOLAR)).toMatchObject({
      ok: true,
      value: { goals: ['Reach people with insomnia'] },
    });
    const wellness = resolvePlaybook({
      businessModel: 'quote_project',
      claimPacks: ['health_wellness'],
    });
    expect(reasonOf(validateFor(health, wellness))).toBe('health_condition_segmentation');
  });

  it('names the launch brief in every validation message', () => {
    for (const overrides of [
      { goals: [] },
      { audiences: [] },
      { constraints: Array.from({ length: 11 }, (_, i) => `c${String(i)}`) },
    ]) {
      const result = validateBrief(input(overrides));
      expect(result.ok ? '' : result.error.message).toMatch(/^Invalid launch brief: /);
    }
  });
});

describe('baseline', () => {
  it('ranges a window back from its last day, inclusive', () => {
    expect(baselineRange(28, '2026-12-02')).toEqual({ from: '2026-11-05', to: '2026-12-02' });
    expect(baselineRange(90, '2026-12-02')).toEqual({ from: '2026-09-04', to: '2026-12-02' });
  });

  it('computes the KPIs: sums, rates to four decimals and page-one queries', () => {
    const window = baselineWindow(28, '2026-12-02', {
      sessions: 3,
      engagedSessions: 2,
      keyEvents: 1,
      searchClicks: 2,
      searchImpressions: 7,
      metaLeads: 4,
      queryPositions: [
        { query: 'sound bath', position: 3.2 },
        { query: 'sound bath', position: 4 },
        { query: 'sound bath price', position: 10 },
        { query: 'gong bath', position: 10.4 },
        { query: 'broken', position: 0 },
      ],
    });
    expect(window).toEqual({
      days: 28,
      from: '2026-11-05',
      to: '2026-12-02',
      kpis: {
        sessions: 3,
        engagedSessions: 2,
        keyEvents: 1,
        keyEventRate: 0.3333,
        searchClicks: 2,
        searchImpressions: 7,
        searchCtr: 0.2857,
        queriesInTop10: 2,
        metaLeads: 4,
      },
    });
  });

  it('leaves the rates empty without sessions or impressions', () => {
    const window = baselineWindow(90, '2026-12-02', {
      sessions: 0,
      engagedSessions: 0,
      keyEvents: 0,
      searchClicks: 0,
      searchImpressions: 0,
      metaLeads: 0,
      queryPositions: [],
    });
    expect(window.kpis).toMatchObject({ keyEventRate: null, searchCtr: null, queriesInTop10: 0 });
  });
});
