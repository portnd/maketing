import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { AB_RULE, judgeVariantGroup, twoProportionZ } from './ab-test.js';
import {
  attribute,
  leadsBetween,
  sessionsBetween,
  type CampaignDay,
  type ItemFacts,
  type ItemPerformance,
} from './attribution.js';
import {
  decayedQuality,
  detectFatigue,
  rankWhatWorks,
  weekQuality,
  weeklyTrend,
  type RoundFacts,
} from './scorecard.js';
import { applySettings, DEFAULT_SETTINGS } from './settings.js';
import { addDays, bangkokMidnight } from './time.js';
import {
  campaignCode,
  campaignCodeIn,
  landingUrl,
  LANDING_GOALS,
  LANDING_PAGE_KEYS,
  NO_LANDING_PAGES,
  trackingLink,
} from './tracking-link.js';

const TODAY = '2026-12-02';
const NOW = new Date('2026-12-02T05:00:00Z');

let counter = 0;
function item(overrides: Partial<ItemFacts> & { publishedOn?: string } = {}): ItemFacts {
  counter += 1;
  const { publishedOn = '2026-11-20', ...rest } = overrides;
  return {
    id: `01938f3e-0000-7000-8000-${String(counter).padStart(12, '0')}`,
    title: `Item ${String(counter)}`,
    format: 'caption',
    channel: 'instagram',
    audience: 'b2c',
    goal: 'booking_request',
    hookType: 'question',
    trendSignalIds: [],
    variantGroup: null,
    variantLabel: null,
    publishedAt: new Date(bangkokMidnight(publishedOn).getTime() + 3_600_000),
    ...rest,
  };
}

/** One GA4 row a day for `days` days from `from`. */
function ga4(
  facts: ItemFacts,
  from: string,
  days: number,
  sessions: number,
  keyEvents: number,
): CampaignDay[] {
  return Array.from({ length: days }, (_, index) => ({
    date: addDays(from, index),
    campaign: campaignCode(facts.id).toUpperCase(),
    sessions,
    keyEvents,
    revenueMinor: 100,
    currency: 'THB',
  }));
}

function performed(
  facts: ItemFacts,
  leadsPerDay: number,
  days = 7,
  sessions = 10,
): ItemPerformance {
  const [result] = attribute(
    [facts],
    ga4(facts, dateOf(facts), days, sessions, leadsPerDay),
    [],
    TODAY,
  );
  if (result === undefined) throw new Error('no result');
  return result;
}

const dateOf = (facts: ItemFacts) =>
  new Date(facts.publishedAt.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);

describe('tracking links', () => {
  const pages = {
    ...NO_LANDING_PAGES,
    default: 'https://brand.example/',
    booking_request: 'https://brand.example/book?ref=ig&utm_source=old',
  };
  const linked = {
    id: '01938f3e-0000-7000-8000-0123456789ab',
    channel: 'instagram',
    goal: 'booking_request',
    variantLabel: 'b',
  };

  it('tags the goal’s landing page, or the default one', () => {
    expect(campaignCode(linked.id)).toBe('ct-0123456789ab');
    expect(trackingLink(linked, pages)).toBe(
      'https://brand.example/book?ref=ig&utm_source=instagram&utm_medium=social&utm_campaign=ct-0123456789ab&utm_content=b',
    );
    expect(trackingLink({ ...linked, goal: 'awareness', variantLabel: null }, pages)).toBe(
      'https://brand.example/?utm_source=instagram&utm_medium=social&utm_campaign=ct-0123456789ab',
    );
    expect(trackingLink({ ...linked, goal: null }, NO_LANDING_PAGES)).toBeNull();
    expect(trackingLink({ ...linked, channel: 'website' }, pages)).toBeNull();
  });

  it('has a landing page per lead conversion and sends each goal to its own (ADR 0049)', () => {
    expect(LANDING_GOALS).toEqual([
      'line_add',
      'booking_request',
      'quote_request',
      'b2b_quote',
      'phone_call',
      'form_lead',
      'purchase',
    ]);
    expect(LANDING_PAGE_KEYS).toEqual(['default', ...LANDING_GOALS]);
    expect(Object.keys(NO_LANDING_PAGES)).toEqual([...LANDING_PAGE_KEYS]);
    for (const goal of LANDING_GOALS) {
      const own = {
        ...NO_LANDING_PAGES,
        default: 'https://brand.example/',
        [goal]: `https://brand.example/${goal}`,
      };
      expect(trackingLink({ ...linked, goal, variantLabel: null }, own)).toBe(
        `https://brand.example/${goal}?utm_source=instagram&utm_medium=social&utm_campaign=ct-0123456789ab`,
      );
      expect(
        trackingLink(
          {
            ...linked,
            goal: 'quote_request' === goal ? 'purchase' : 'quote_request',
            variantLabel: null,
          },
          own,
        ),
      ).toBe(
        'https://brand.example/?utm_source=instagram&utm_medium=social&utm_campaign=ct-0123456789ab',
      );
    }
  });

  it('accepts only https landing pages and drops their utm parameters and fragment', () => {
    expect(landingUrl('https://brand.example/a?utm_campaign=x&UTM_Source=y&keep=1#frag')).toBe(
      'https://brand.example/a?keep=1',
    );
    expect(landingUrl('http://brand.example/')).toBeUndefined();
    expect(landingUrl('javascript:alert(1)')).toBeUndefined();
    expect(landingUrl('https://user@brand.example/')).toBeUndefined();
  });

  it('finds a campaign code as a whole token, ignoring case', () => {
    expect(campaignCodeIn('Boost CT-0123456789AB (Dec)')).toBe('ct-0123456789ab');
    expect(campaignCodeIn('act-0123456789ab')).toBeUndefined();
    expect(campaignCodeIn('ct-0123456789abc')).toBeUndefined();
    expect(campaignCodeIn('ct-0123 then ct-0123456789ab')).toBe('ct-0123456789ab');
    expect(campaignCodeIn('ct-0123456789ag')).toBeUndefined();
    expect(campaignCodeIn('summer sale')).toBeUndefined();
  });

  it('round-trips every item id through its code (property)', () => {
    fc.assert(
      fc.property(fc.uuid(), (id) => {
        expect(campaignCodeIn(`Boost ${campaignCode(id)}`)).toBe(campaignCode(id));
      }),
    );
  });
});

describe('settings', () => {
  it('merges a change and validates it', () => {
    const changed = applySettings(DEFAULT_SETTINGS, {
      landingPages: { default: 'https://brand.example/?utm_medium=x', line_add: null },
      halfLifeWeeks: 4,
    });
    expect(changed).toEqual({
      ok: true,
      value: {
        landingPages: { ...NO_LANDING_PAGES, default: 'https://brand.example/' },
        halfLifeWeeks: 4,
        staleAfterWeeks: 8,
      },
    });
    expect(
      applySettings(DEFAULT_SETTINGS, { landingPages: { b2b_quote: 'http://x.co' } }),
    ).toMatchObject({
      ok: false,
      error: { details: { field: 'landingPages.b2b_quote' } },
    });
    expect(
      applySettings(DEFAULT_SETTINGS, {
        landingPages: { quote_request: 'https://brand.example/survey', purchase: 'ftp://x.co' },
      }),
    ).toMatchObject({ ok: false, error: { details: { field: 'landingPages.purchase' } } });
    expect(
      applySettings(DEFAULT_SETTINGS, {
        landingPages: { phone_call: 'https://brand.example/call' },
      }),
    ).toMatchObject({
      ok: true,
      value: { landingPages: { phone_call: 'https://brand.example/call' } },
    });
    expect(applySettings(DEFAULT_SETTINGS, { halfLifeWeeks: 0 })).toMatchObject({
      ok: false,
      error: { details: { field: 'halfLifeWeeks' } },
    });
    expect(applySettings(DEFAULT_SETTINGS, { staleAfterWeeks: 53 })).toMatchObject({
      ok: false,
      error: { details: { field: 'staleAfterWeeks' } },
    });
  });
});

describe('attribution', () => {
  it('counts the 30 days from publication up to today, GA4 and Meta, per item', () => {
    const facts = item({ publishedOn: '2026-11-01' });
    const other = item({ publishedOn: '2026-11-25' });
    const rows: CampaignDay[] = [
      ...ga4(facts, '2026-10-31', 1, 99, 99), // before publication
      ...ga4(facts, '2026-11-01', 2, 10, 1),
      ...ga4(facts, '2026-12-01', 1, 99, 99), // day 31
      {
        date: '2026-11-02',
        campaign: 'summer',
        sessions: 5,
        keyEvents: 5,
        revenueMinor: 0,
        currency: 'THB',
      },
      {
        date: '2026-11-26',
        campaign: campaignCode(other.id),
        sessions: 3,
        keyEvents: 0,
        revenueMinor: 50,
        currency: 'USD',
      },
      {
        date: '2026-12-03',
        campaign: campaignCode(other.id),
        sessions: 9,
        keyEvents: 9,
        revenueMinor: 0,
        currency: 'USD',
      },
    ];
    const meta = [
      { date: '2026-11-02', campaignName: `Boost ${campaignCode(facts.id)}`, leads: 4 },
      { date: '2026-11-02', campaignName: 'Brand awareness', leads: 7 },
      { date: '2026-10-01', campaignName: `Boost ${campaignCode(facts.id)}`, leads: 7 },
    ];
    const [first, second] = attribute([facts, other], rows, meta, TODAY);
    expect(first).toMatchObject({
      publishedOn: '2026-11-01',
      sessions: 20,
      keyEvents: 2,
      metaLeads: 4,
      leads: 6,
      revenue: [{ currency: 'THB', minor: 200 }],
      days: [
        { date: '2026-11-01', sessions: 10, keyEvents: 1, metaLeads: 0 },
        { date: '2026-11-02', sessions: 10, keyEvents: 1, metaLeads: 4 },
      ],
    });
    expect(second).toMatchObject({
      sessions: 3,
      leads: 0,
      revenue: [{ currency: 'USD', minor: 50 }],
    });
    if (first === undefined) throw new Error('missing');
    expect(leadsBetween(first, '2026-11-02', '2026-11-02')).toBe(5);
    expect(sessionsBetween(first, '2026-11-01', '2026-11-01')).toBe(10);
  });
});

describe('A/B winner rule', () => {
  const pair = (
    a: { sessions: number; leads: number; on?: string },
    b: { sessions: number; leads: number; on?: string },
    days = 10,
  ) => {
    const first = item({ variantGroup: 'g', variantLabel: 'a', publishedOn: a.on ?? '2026-11-10' });
    const second = item({
      variantGroup: 'g',
      variantLabel: 'b',
      publishedOn: b.on ?? '2026-11-10',
    });
    const rows = [
      ...ga4(first, a.on ?? '2026-11-10', days, a.sessions / days, a.leads / days),
      ...ga4(second, b.on ?? '2026-11-10', days, b.sessions / days, b.leads / days),
    ];
    return attribute([first, second], rows, [], TODAY);
  };

  it('declares a clear winner over the same days only', () => {
    const outcome = judgeVariantGroup(
      'g',
      pair({ sessions: 500, leads: 50 }, { sessions: 500, leads: 10 }),
      TODAY,
    );
    expect(outcome).toMatchObject({
      status: 'winner',
      winner: 'a',
      reason: 'clear_winner',
      // 28 days would end 2026-12-07; the window stops at yesterday.
      window: { from: '2026-11-10', to: '2026-12-01' },
      variants: [
        { label: 'a', sessions: 500, leads: 50, rate: 0.1 },
        { label: 'b', sessions: 500, leads: 10, rate: 0.02 },
      ],
    });
    // b published later: a's earlier days do not count.
    const late = judgeVariantGroup(
      'g',
      pair(
        { sessions: 500, leads: 50, on: '2026-11-01' },
        { sessions: 500, leads: 10, on: '2026-11-06' },
      ),
      TODAY,
    );
    expect(late.window?.from).toBe('2026-11-06');
    expect(late.variants[0]?.sessions).toBe(250);
  });

  it('is insufficient or inconclusive below the rule', () => {
    expect(
      judgeVariantGroup('g', pair({ sessions: 90, leads: 50 }, { sessions: 500, leads: 10 }), TODAY)
        .reason,
    ).toBe('too_few_sessions');
    expect(
      judgeVariantGroup('g', pair({ sessions: 500, leads: 4 }, { sessions: 500, leads: 4 }), TODAY)
        .reason,
    ).toBe('too_few_leads');
    expect(
      judgeVariantGroup(
        'g',
        pair({ sessions: 500, leads: 11 }, { sessions: 500, leads: 10 }),
        TODAY,
      ).reason,
    ).toBe('lift_too_small');
    expect(
      judgeVariantGroup('g', pair({ sessions: 200, leads: 9 }, { sessions: 200, leads: 6 }), TODAY)
        .reason,
    ).toBe('not_significant');
    expect(
      judgeVariantGroup(
        'g',
        pair({ sessions: 1, leads: 1 }, { sessions: 1, leads: 1 }).slice(0, 1),
        TODAY,
      ),
    ).toMatchObject({
      status: 'insufficient',
      reason: 'single_variant',
      window: null,
    });
    expect(
      judgeVariantGroup(
        'g',
        pair({ sessions: 500, leads: 50, on: TODAY }, { sessions: 500, leads: 10, on: TODAY }),
        TODAY,
      ).reason,
    ).toBe('window_not_started');
    expect(twoProportionZ({ successes: 0, trials: 0 }, { successes: 1, trials: 2 })).toBe(0);
    expect(twoProportionZ({ successes: 0, trials: 5 }, { successes: 0, trials: 5 })).toBe(0);
  });

  it('keeps the newest item for a repeated label', () => {
    const old = item({ variantGroup: 'g', variantLabel: 'a', publishedOn: '2026-11-01' });
    const fresh = item({ variantGroup: 'g', variantLabel: 'a', publishedOn: '2026-11-05' });
    const other = item({ variantGroup: 'h', variantLabel: 'a' });
    const outcome = judgeVariantGroup('g', attribute([old, fresh, other], [], [], TODAY), TODAY);
    expect(outcome.variants).toEqual([
      { label: 'a', itemId: fresh.id, sessions: 0, leads: 0, rate: 0 },
    ]);
  });

  it('never depends on label order and never crowns a winner below the minimum sample (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 60 }),
        fc.integer({ min: 0, max: 60 }),
        (sa, sb, la, lb) => {
          const items = pair(
            { sessions: sa * 10, leads: la * 10 },
            { sessions: sb * 10, leads: lb * 10 },
          );
          const outcome = judgeVariantGroup('g', items, TODAY);
          const reversed = judgeVariantGroup('g', [...items].reverse(), TODAY);
          expect(reversed.winner).toBe(outcome.winner);
          const tooFewSessions =
            sa * 10 < AB_RULE.minSessionsPerVariant || sb * 10 < AB_RULE.minSessionsPerVariant;
          expect(tooFewSessions ? outcome.winner : null).toBeNull();
        },
      ),
    );
  });
});

describe('what works now', () => {
  it('ranks by decayed leads per item, newest first on ties', () => {
    const items = [
      performed(item({ format: 'reel_script', publishedOn: '2026-11-25' }), 2),
      performed(item({ format: 'carousel', publishedOn: '2026-09-01' }), 3),
      performed(item({ format: 'caption', publishedOn: '2026-11-25' }), 2),
      performed(item({ hookType: null, publishedOn: '2026-11-25' }), 2),
    ];
    const ranked = rankWhatWorks(items, 'format', NOW, 6);
    expect(ranked.map((value) => value.value)).toEqual(['caption', 'reel_script', 'carousel']);
    expect(ranked[2]).toMatchObject({ items: 1, leads: 21, latestPublishedOn: '2026-09-01' });
    expect(rankWhatWorks(items, 'hookType', NOW, 6).map((value) => value.items)).toEqual([3]);
  });

  it('never ranks an older equal result above a newer one (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: 1, max: 9 }),
        fc.integer({ min: 1, max: 52 }),
        (ageA, ageB, leads, halfLife) => {
          const newer = Math.min(ageA, ageB);
          const older = Math.max(ageA, ageB);
          const items = [
            performed(item({ format: 'story', publishedOn: addDays(TODAY, -older - 7) }), leads),
            performed(item({ format: 'caption', publishedOn: addDays(TODAY, -newer - 7) }), leads),
          ];
          const ranked = rankWhatWorks(items, 'format', NOW, halfLife);
          expect(older === newer || ranked[0]?.value === 'caption').toBe(true);
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe('fatigue', () => {
  const series = (
    format: string,
    baselineLeads: number,
    recentLeads: number,
    lastLeads = recentLeads,
  ) => {
    const cutoff = addDays(TODAY, -7);
    const at = (daysBack: number, leads: number) =>
      performed(item({ format, publishedOn: addDays(cutoff, -daysBack) }), leads, 7);
    return [
      at(40, baselineLeads),
      at(50, baselineLeads),
      at(60, baselineLeads),
      at(20, recentLeads),
      at(25, recentLeads),
      at(5, lastLeads),
    ];
  };

  it('flags a sustained drop against its own baseline', () => {
    const flags = detectFatigue(series('carousel', 2, 0.5, 0.5), TODAY, () => null);
    expect(flags.filter((flag) => flag.dimension === 'format')).toEqual([
      {
        dimension: 'format',
        value: 'carousel',
        recentItems: 3,
        baselineItems: 3,
        recentLeadsPerItem: 3.5,
        baselineLeadsPerItem: 14,
        since: addDays(TODAY, -34),
      },
    ]);
  });

  it('does not flag a recovery, a small sample or a baseline without leads', () => {
    const recovering = detectFatigue(
      [
        ...series('caption', 2, 0.5, 2),
        performed(item({ format: 'caption', publishedOn: addDays(TODAY, -10) }), 2),
      ],
      TODAY,
      () => null,
    );
    expect(recovering.filter((flag) => flag.dimension === 'format')).toEqual([]);
    expect(detectFatigue(series('story', 2, 0.5).slice(1), TODAY, () => null)).toEqual([]);
    expect(detectFatigue(series('story', 0, 0), TODAY, () => null)).toEqual([]);
  });

  it('groups topics through their first trend signal', () => {
    const flags = detectFatigue(series('story', 2, 0), TODAY, (perf) =>
      perf.format === 'story' ? 'sleep' : null,
    );
    expect(flags.map((flag) => `${flag.dimension}:${flag.value}`)).toEqual([
      'format:story',
      'hookType:question',
      'topic:sleep',
    ]);
  });
});

describe('quality signals', () => {
  const at = (iso: string) => new Date(iso);
  const rounds: RoundFacts[] = [
    // Item 1: approved first time, 2 findings, 24 h.
    {
      itemId: 'i1',
      round: 1,
      submittedAt: at('2026-11-23T03:00:00Z'),
      findings: 2,
      outcome: 'approved',
      decidedAt: at('2026-11-24T03:00:00Z'),
      firstSubmittedAt: at('2026-11-23T03:00:00Z'),
      priorApprovals: 0,
    },
    // Item 2: sent back, then approved 48 h after the first submission.
    {
      itemId: 'i2',
      round: 1,
      submittedAt: at('2026-11-23T03:00:00Z'),
      findings: 4,
      outcome: 'changes_requested',
      decidedAt: at('2026-11-23T05:00:00Z'),
      firstSubmittedAt: at('2026-11-23T03:00:00Z'),
      priorApprovals: 0,
    },
    {
      itemId: 'i2',
      round: 2,
      submittedAt: at('2026-11-24T03:00:00Z'),
      findings: 0,
      outcome: 'approved',
      decidedAt: at('2026-11-25T03:00:00Z'),
      firstSubmittedAt: at('2026-11-23T03:00:00Z'),
      priorApprovals: 0,
    },
    // Item 3: still in review.
    {
      itemId: 'i3',
      round: 1,
      submittedAt: at('2026-11-25T03:00:00Z'),
      findings: 0,
      outcome: null,
      decidedAt: null,
      firstSubmittedAt: at('2026-11-25T03:00:00Z'),
      priorApprovals: 0,
    },
    // Item 1 revised and approved again: not a first approval.
    {
      itemId: 'i1',
      round: 2,
      submittedAt: at('2026-11-26T03:00:00Z'),
      findings: 0,
      outcome: 'approved',
      decidedAt: at('2026-11-26T05:00:00Z'),
      firstSubmittedAt: at('2026-11-23T03:00:00Z'),
      priorApprovals: 1,
    },
  ];

  it('measures one week', () => {
    expect(weekQuality(rounds, '2026-11-23')).toEqual({
      firstDecisions: 2,
      firstPassRate: 0.5,
      firstApprovals: 2,
      revisionsPerItem: 0.5,
      medianHoursToApprove: 36,
      submissions: 5,
      findingsPerSubmission: 1.2,
    });
    expect(weekQuality(rounds, '2026-11-30')).toEqual({
      firstDecisions: 0,
      firstPassRate: null,
      firstApprovals: 0,
      revisionsPerItem: null,
      medianHoursToApprove: null,
      submissions: 0,
      findingsPerSubmission: null,
    });
    expect(weekQuality(rounds.slice(0, 1), '2026-11-23').medianHoursToApprove).toBe(24);
  });

  it('weighs older reviews less in the decayed summary', () => {
    const old = { ...rounds[1], decidedAt: at('2026-06-01T00:00:00Z') } as RoundFacts;
    const summary = decayedQuality([...rounds.slice(0, 1), old], NOW, 6);
    expect(summary.firstPassRate).toBeGreaterThan(0.9);
  });

  it('builds the weekly trend with publication cohorts', () => {
    const items = [performed(item({ publishedOn: '2026-11-24' }), 1, 3, 4)];
    const trend = weeklyTrend(items, rounds, ['2026-11-16', '2026-11-23']);
    expect(trend[0]).toMatchObject({ week: '2026-11-16', published: 0, leadsPerPublished: null });
    expect(trend[1]).toMatchObject({
      week: '2026-11-23',
      published: 1,
      sessions: 12,
      leads: 3,
      leadsPerPublished: 3,
      firstPassRate: 0.5,
    });
  });
});
