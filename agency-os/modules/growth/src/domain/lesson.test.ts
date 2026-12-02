import type { TenantId, UserId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { attribute, type ItemFacts } from './attribution.js';
import {
  decideLesson,
  evaluateLesson,
  inScope,
  LESSON_RULE,
  proposeLesson,
  recheckLesson,
  recheckWindow,
  requestRetirement,
  validateLessonInput,
  type Evaluation,
  type Lesson,
  type LessonId,
  type LessonInput,
  type ScopeVocabulary,
} from './lesson.js';
import type { RoundFacts } from './scorecard.js';
import { addDays, bangkokMidnight } from './time.js';
import { campaignCode } from './tracking-link.js';
import type { BrandId } from './trend-signal.js';

const TODAY = '2026-12-02';
const NOW = new Date('2026-12-02T05:00:00Z');
const REVIEWER = '01938f3e-0000-7000-8000-0000000000a1' as UserId;
const VOCABULARY: ScopeVocabulary = {
  formats: ['caption', 'reel_script', 'carousel'],
  channels: ['instagram', 'tiktok'],
  hookTypes: ['question', 'story'],
  audiences: ['b2c', 'b2b'],
  goals: ['line_add', 'booking_request'],
};
const ITEM = '01938f3e-0000-7000-8000-000000000001';

const input = (overrides: Partial<LessonInput> = {}): LessonInput => ({
  statement: '  Reels ที่เปิดด้วยคำถาม ได้ลีดมากกว่า ',
  area: 'hook',
  metric: 'leads_per_item',
  direction: 'higher',
  scope: { format: 'reel_script', hookType: 'question' },
  evidence: {
    itemIds: [ITEM.toUpperCase()],
    metricDeltas: [{ label: ' leads/item ', from: 1, to: 3 }],
    reviewerComments: 2,
  },
  evidenceFrom: '2026-10-01',
  evidenceTo: '2026-11-30',
  ...overrides,
});

describe('lesson proposals', () => {
  it('validates and normalises a proposal', () => {
    expect(validateLessonInput(input(), VOCABULARY, TODAY)).toEqual({
      ok: true,
      value: {
        statement: 'Reels ที่เปิดด้วยคำถาม ได้ลีดมากกว่า',
        area: 'hook',
        metric: 'leads_per_item',
        direction: 'higher',
        scope: {
          format: 'reel_script',
          channel: null,
          hookType: 'question',
          audience: null,
          goal: null,
        },
        evidence: {
          itemIds: [ITEM],
          metricDeltas: [{ label: 'leads/item', from: 1, to: 3 }],
          reviewerComments: 2,
        },
        evidenceFrom: '2026-10-01',
        evidenceTo: '2026-11-30',
      },
    });
    const bare = validateLessonInput(input({ evidence: {} }), VOCABULARY, TODAY);
    expect(bare.ok && bare.value.evidence).toEqual({
      itemIds: [],
      metricDeltas: [],
      reviewerComments: 0,
    });
  });

  it('sends brand identity to the Brand Profile flow', () => {
    expect(validateLessonInput(input({ area: 'brand_identity' }), VOCABULARY, TODAY)).toMatchObject(
      {
        ok: false,
        error: { code: 'CONFLICT', details: { reason: 'brand_identity_needs_profile_version' } },
      },
    );
  });

  it.each([
    [{ statement: ' ' }, 'statement'],
    [{ statement: 'ก'.repeat(501) }, 'statement'],
    [{ area: 'voice' }, 'area'],
    [{ metric: 'likes' }, 'metric'],
    [{ direction: 'sideways' }, 'direction'],
    [{ scope: {} }, 'scope'],
    [{ scope: { format: 'tweet' } }, 'scope.format'],
    [{ scope: { channel: 'myspace' } }, 'scope.channel'],
    [{ scope: { hookType: 'pun' } }, 'scope.hookType'],
    [{ scope: { audience: 'all' } }, 'scope.audience'],
    [{ scope: { goal: 'fame' } }, 'scope.goal'],
    [{ evidence: { itemIds: ['nope'] } }, 'evidence.itemIds'],
    [
      {
        evidence: {
          itemIds: Array.from(
            { length: 21 },
            (_, i) => `01938f3e-0000-7000-8000-${String(i).padStart(12, '0')}`,
          ),
        },
      },
      'evidence.itemIds',
    ],
    [{ evidence: { metricDeltas: [{ label: '', from: 1, to: 2 }] } }, 'evidence.metricDeltas'],
    [
      { evidence: { metricDeltas: [{ label: 'x', from: Number.NaN, to: 2 }] } },
      'evidence.metricDeltas',
    ],
    [{ evidence: { reviewerComments: -1 } }, 'evidence.reviewerComments'],
    [{ evidenceFrom: 'soon' }, 'evidenceFrom'],
    [{ evidenceTo: '2026-09-01' }, 'evidenceTo'],
    [{ evidenceTo: '2026-12-03' }, 'evidenceTo'],
    [{ evidenceFrom: '2026-01-01' }, 'evidenceTo'],
  ] as const)('refuses %o (%s)', (overrides, field) => {
    expect(validateLessonInput(input(overrides), VOCABULARY, TODAY)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });
});

let counter = 0;
function published(
  overrides: Partial<ItemFacts> & { readonly on: string; readonly leads: number },
): ItemFacts & { leads: number } {
  counter += 1;
  const { on, leads, ...rest } = overrides;
  return {
    id: `01938f3e-0000-7000-8000-${String(counter).padStart(12, '0')}`,
    title: 't',
    format: 'caption',
    channel: 'instagram',
    audience: 'b2c',
    goal: null,
    hookType: null,
    trendSignalIds: [],
    variantGroup: null,
    variantLabel: null,
    publishedAt: new Date(bangkokMidnight(on).getTime() + 3_600_000),
    leads,
    ...rest,
  };
}

function performance(rows: readonly (ItemFacts & { leads: number })[]) {
  const ga4 = rows.map((row) => ({
    date: new Date(row.publishedAt.getTime() + 7 * 3_600_000).toISOString().slice(0, 10),
    campaign: campaignCode(row.id),
    sessions: 10,
    keyEvents: row.leads,
    revenueMinor: 0,
    currency: 'THB',
  }));
  return attribute(rows, ga4, [], TODAY);
}

const claim = {
  metric: 'leads_per_item' as const,
  direction: 'higher' as const,
  scope: { format: 'reel_script', channel: null, hookType: null, audience: null, goal: null },
};
const window = { from: '2026-10-01', to: '2026-11-30' };

describe('the lesson rule', () => {
  it('holds when the scope is at least 20% better with enough items on both sides', () => {
    const items = performance([
      published({ format: 'reel_script', on: '2026-11-01', leads: 5 }),
      published({ format: 'reel_script', on: '2026-11-05', leads: 6 }),
      published({ format: 'reel_script', on: '2026-11-09', leads: 7 }),
      published({ on: '2026-11-02', leads: 2 }),
      published({ on: '2026-11-06', leads: 3 }),
      published({ on: '2026-11-10', leads: 2 }),
      published({ on: '2026-12-01', leads: 99 }), // outside the window
    ]);
    const evaluation = evaluateLesson(claim, window, { items, rounds: [] }, 6);
    expect(evaluation).toMatchObject({ outcome: 'holds', scopeItems: 3, otherItems: 3 });
    expect(evaluation.scopeValue).toBeGreaterThan(5);
    expect(
      evaluateLesson({ ...claim, direction: 'lower' }, window, { items, rounds: [] }, 6).outcome,
    ).toBe('does_not_hold');
    expect(evaluateLesson(claim, window, { items: items.slice(1), rounds: [] }, 6)).toMatchObject({
      outcome: 'insufficient',
      scopeItems: 2,
    });
    const flat = performance([
      published({ format: 'reel_script', on: '2026-11-01', leads: 3 }),
      published({ format: 'reel_script', on: '2026-11-05', leads: 3 }),
      published({ format: 'reel_script', on: '2026-11-09', leads: 3 }),
      published({ on: '2026-11-02', leads: 3 }),
      published({ on: '2026-11-06', leads: 3 }),
      published({ on: '2026-11-10', leads: 3 }),
    ]);
    expect(evaluateLesson(claim, window, { items: flat, rounds: [] }, 6).outcome).toBe(
      'does_not_hold',
    );
  });

  it('checks a lower claim and the first-pass rate from first decisions', () => {
    const round = (
      format: string,
      approved: boolean,
      day: string,
    ): RoundFacts & Parameters<typeof inScope>[0] => ({
      itemId: `${format}-${day}`,
      round: 1,
      submittedAt: new Date(`${day}T01:00:00Z`),
      findings: 0,
      outcome: approved ? 'approved' : 'changes_requested',
      decidedAt: new Date(`${day}T03:00:00Z`),
      firstSubmittedAt: new Date(`${day}T01:00:00Z`),
      priorApprovals: 0,
      format,
      channel: 'instagram',
      hookType: null,
      audience: 'b2c',
      goal: null,
    });
    const rounds = [
      round('carousel', false, '2026-11-01'),
      round('carousel', false, '2026-11-02'),
      round('carousel', true, '2026-11-03'),
      round('caption', true, '2026-11-04'),
      round('caption', true, '2026-11-05'),
      round('caption', true, '2026-11-06'),
      { ...round('caption', true, '2026-11-07'), round: 2 },
      { ...round('caption', true, '2026-11-08'), decidedAt: null, outcome: null },
    ];
    const evaluation = evaluateLesson(
      {
        metric: 'first_pass_rate',
        direction: 'lower',
        scope: { ...claim.scope, format: 'carousel' },
      },
      window,
      { items: [], rounds },
      6,
    );
    expect(evaluation).toMatchObject({
      outcome: 'holds',
      scopeItems: 3,
      otherItems: 3,
      otherValue: 1,
    });
  });

  it('matches every scope field', () => {
    const facts = {
      format: 'caption',
      channel: 'tiktok',
      hookType: 'story',
      audience: 'b2b',
      goal: 'line_add',
    };
    const none = { format: null, channel: null, hookType: null, audience: null, goal: null };
    expect(inScope(facts, { ...none, channel: 'tiktok', goal: 'line_add' })).toBe(true);
    expect(inScope(facts, { ...none, hookType: 'question' })).toBe(false);
    expect(inScope(facts, { ...none, audience: 'b2c' })).toBe(false);
    expect(inScope(facts, { ...none, format: 'carousel' })).toBe(false);
  });

  it('re-checks the last eight weeks up to yesterday', () => {
    expect(recheckWindow(TODAY)).toEqual({ from: addDays(TODAY, -56), to: '2026-12-01' });
    expect(LESSON_RULE.recheckWeeks).toBe(8);
  });

  it('weighs newer evidence more, so the same results only later never count less (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 1, max: 30 }),
        (scopeLeads, shift) => {
          const build = (offset: number) =>
            performance([
              published({
                format: 'reel_script',
                on: addDays('2026-10-05', offset),
                leads: scopeLeads + 5,
              }),
              published({
                format: 'reel_script',
                on: addDays('2026-10-06', offset),
                leads: scopeLeads + 5,
              }),
              published({
                format: 'reel_script',
                on: addDays('2026-10-07', offset),
                leads: scopeLeads + 5,
              }),
              published({ on: '2026-10-05', leads: 1 }),
              published({ on: '2026-10-06', leads: 1 }),
              published({ on: '2026-10-07', leads: 1 }),
            ]);
          const early = evaluateLesson(claim, window, { items: build(0), rounds: [] }, 6);
          const later = evaluateLesson(claim, window, { items: build(shift), rounds: [] }, 6);
          expect(later.scopeValue).toBeGreaterThanOrEqual(early.scopeValue ?? 0);
        },
      ),
      { numRuns: 30 },
    );
  });
});

const HOLDS: Evaluation = {
  outcome: 'holds',
  from: '2026-10-01',
  to: '2026-11-30',
  scopeItems: 3,
  otherItems: 3,
  scopeValue: 6,
  otherValue: 2,
};

function proposed(): Lesson {
  const valid = validateLessonInput(input(), VOCABULARY, TODAY);
  if (!valid.ok) throw valid.error;
  const lesson = proposeLesson(valid.value, {
    id: '01938f3e-0000-7000-8000-0000000000b1' as LessonId,
    tenantId: '01938f3e-0000-7000-8000-000000000001' as TenantId,
    brandId: '01938f3e-0000-7000-8000-000000000003' as BrandId,
    approvalId: 'approval-1',
    evaluation: HOLDS,
    createdBy: { type: 'agent', id: 'claude-chat' },
    now: NOW,
  });
  if (!lesson.ok) throw lesson.error;
  return lesson.value;
}

describe('the lesson lifecycle', () => {
  it('needs the rule to hold before it is proposed', () => {
    const valid = validateLessonInput(input(), VOCABULARY, TODAY);
    if (!valid.ok) throw valid.error;
    const context = {
      id: 'l' as LessonId,
      tenantId: 't' as TenantId,
      brandId: 'b' as BrandId,
      approvalId: 'a',
      createdBy: { type: 'agent' as const, id: 'c' },
      now: NOW,
    };
    expect(
      proposeLesson(valid.value, { ...context, evaluation: { ...HOLDS, outcome: 'insufficient' } }),
    ).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'insufficient_evidence' } },
    });
    expect(
      proposeLesson(valid.value, {
        ...context,
        evaluation: { ...HOLDS, outcome: 'does_not_hold' },
      }),
    ).toMatchObject({
      ok: false,
      error: { details: { reason: 'evidence_does_not_support' } },
    });
    expect(proposed()).toMatchObject({
      status: 'proposed',
      pendingAction: 'adopt',
      openApprovalId: 'approval-1',
    });
  });

  it('is adopted or rejected by a person', () => {
    const later = new Date('2026-12-03T00:00:00Z');
    expect(decideLesson(proposed(), 'approve', REVIEWER, later)).toMatchObject({
      ok: true,
      value: {
        status: 'approved',
        pendingAction: null,
        openApprovalId: null,
        lastConfirmedAt: later,
        decidedBy: REVIEWER,
      },
    });
    expect(decideLesson(proposed(), 'reject', REVIEWER, later)).toMatchObject({
      ok: true,
      value: { status: 'rejected', lastConfirmedAt: null },
    });
  });

  it('turns stale when the effect is gone or the evidence runs dry, and is then retired or re-approved', () => {
    const adopted = decideLesson(proposed(), 'approve', REVIEWER, NOW);
    if (!adopted.ok) throw adopted.error;
    const week = 7 * 24 * 3_600_000;
    const at = (weeks: number) => new Date(NOW.getTime() + weeks * week);

    expect(recheckLesson(adopted.value, HOLDS, at(1), 8)).toMatchObject({
      status: 'approved',
      lastConfirmedAt: at(1),
      lastCheckedAt: at(1),
    });
    expect(
      recheckLesson(adopted.value, { ...HOLDS, outcome: 'insufficient' }, at(7), 8),
    ).toMatchObject({
      status: 'approved',
      lastConfirmedAt: NOW,
    });
    expect(
      recheckLesson(adopted.value, { ...HOLDS, outcome: 'insufficient' }, at(8), 8),
    ).toMatchObject({
      status: 'stale',
      staleReason: 'no_recent_evidence',
    });
    const gone = recheckLesson(adopted.value, { ...HOLDS, outcome: 'does_not_hold' }, at(1), 8);
    expect(gone).toMatchObject({ status: 'stale', staleReason: 'effect_gone', staleSince: at(1) });
    if (gone === undefined) throw new Error('missing');
    expect(recheckLesson(gone, HOLDS, at(2), 8)).toBeUndefined();

    const pending = requestRetirement(gone, 'approval-2', at(1));
    if (!pending.ok) throw pending.error;
    expect(pending.value).toMatchObject({
      pendingAction: 'retire',
      openApprovalId: 'approval-2',
      status: 'stale',
    });
    expect(requestRetirement(pending.value, 'approval-3', at(1))).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(recheckLesson(pending.value, HOLDS, at(2), 8)).toBeUndefined();
    expect(decideLesson(pending.value, 'approve', REVIEWER, at(2))).toMatchObject({
      ok: true,
      value: { status: 'retired' },
    });
    expect(decideLesson(pending.value, 'reject', REVIEWER, at(2))).toMatchObject({
      ok: true,
      value: { status: 'approved', staleReason: null, staleSince: null, lastConfirmedAt: at(2) },
    });
    expect(decideLesson(adopted.value, 'approve', REVIEWER, at(2))).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(requestRetirement(proposed(), 'x', at(1))).toMatchObject({ ok: false });
  });
});
