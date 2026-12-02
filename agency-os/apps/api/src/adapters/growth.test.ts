import type {
  BrandId,
  GrowthScorecard,
  GrowthService,
  Lesson,
  LessonId,
  TrendSignal,
  TrendSignalId,
} from '@agency-os/growth';
import { AppError, err, ok, type TenantId, type UserId } from '@agency-os/kernel';
import { describe, expect, it, vi } from 'vitest';
import {
  createGrowthAdapter,
  createLandingPageSource,
  createTrendSignalCheck,
  toLessonDto,
  toScorecardDto,
  toTrendSignalDto,
} from './growth.js';

const TENANT = '01938f3e-0000-7000-8000-000000000001' as TenantId;
const BRAND = '01938f3e-0000-7000-8000-000000000003' as BrandId;
const MEMBER_ID = '01938f3e-0000-7000-8000-0000000000a1' as UserId;
const SCOPE = { tenantId: TENANT, userId: MEMBER_ID };
const AT = new Date('2026-12-02T03:00:00.000Z');

const signal: TrendSignal = {
  id: '01938f3e-0000-7000-8000-0000000000d2' as TrendSignalId,
  tenantId: TENANT,
  brandId: BRAND,
  sourceType: 'search_console_rising',
  topic: 'sound bath',
  topicKey: 'sound bath',
  summary: 'Search demand',
  sourceUrl: null,
  relatedOffer: null,
  relatedAudience: 'HR teams',
  status: 'new',
  state: 'rising',
  momentum: 50,
  peakMomentum: 50,
  stateChangedAt: AT,
  firstObservedOn: '2026-12-01',
  lastObservedOn: '2026-12-01',
  observationCount: 1,
  createdBy: { type: 'system', id: 'growth-trend-scan' },
  createdAt: AT,
  updatedAt: AT,
};

const evaluation = {
  outcome: 'holds' as const,
  from: '2026-11-01',
  to: '2026-11-30',
  scopeItems: 3,
  otherItems: 3,
  scopeValue: 7,
  otherValue: null,
};

const lesson: Lesson = {
  id: '01938f3e-0000-7000-8000-0000000000d3' as LessonId,
  tenantId: TENANT,
  brandId: BRAND,
  statement: 'Reels win',
  area: 'format',
  metric: 'leads_per_item',
  direction: 'higher',
  scope: { format: 'reel_script', channel: null, hookType: null, audience: null, goal: null },
  evidence: {
    itemIds: ['i1'],
    metricDeltas: [{ label: 'leads', from: 1, to: 2 }],
    reviewerComments: 1,
  },
  evidenceFrom: '2026-11-01',
  evidenceTo: '2026-11-30',
  evaluation,
  status: 'stale',
  pendingAction: 'retire',
  openApprovalId: 'approval-1',
  lastConfirmedAt: AT,
  lastCheckedAt: AT,
  lastCheck: { ...evaluation, outcome: 'does_not_hold' },
  staleReason: 'effect_gone',
  staleSince: AT,
  decidedBy: MEMBER_ID,
  decidedAt: AT,
  createdBy: { type: 'agent', id: 'chat' },
  createdAt: AT,
  updatedAt: AT,
};

describe('growth DTOs', () => {
  it('leaves absent values out and writes times as ISO', () => {
    const dto = toTrendSignalDto(signal);
    expect(dto).toMatchObject({ relatedAudience: 'HR teams', stateChangedAt: AT.toISOString() });
    expect(dto).not.toHaveProperty('sourceUrl');
    expect(dto).not.toHaveProperty('relatedOffer');
    const lessonView = toLessonDto(lesson);
    expect(lessonView).toMatchObject({
      scope: { format: 'reel_script' },
      evaluation: { outcome: 'holds', scopeValue: 7 },
      lastCheck: { outcome: 'does_not_hold' },
      staleReason: 'effect_gone',
      staleSince: AT.toISOString(),
      pendingAction: 'retire',
    });
    expect(lessonView.evaluation).not.toHaveProperty('otherValue');
    expect(lessonView.scope).not.toHaveProperty('channel');
    const fresh = toLessonDto({
      ...lesson,
      status: 'proposed',
      pendingAction: 'adopt',
      lastConfirmedAt: null,
      lastCheckedAt: null,
      lastCheck: null,
      staleReason: null,
      staleSince: null,
      decidedBy: null,
      decidedAt: null,
    });
    for (const key of ['lastConfirmedAt', 'lastCheck', 'staleReason', 'decidedBy', 'decidedAt']) {
      expect(fresh).not.toHaveProperty(key);
    }
  });

  it('maps the scorecard', () => {
    const card: GrowthScorecard = {
      generatedAt: AT,
      today: '2026-12-02',
      halfLifeWeeks: 6,
      attributionDays: 30,
      weeks: [
        {
          week: '2026-11-30',
          published: 0,
          sessions: 0,
          leads: 0,
          leadsPerPublished: null,
          firstDecisions: 0,
          firstPassRate: null,
          firstApprovals: 0,
          revisionsPerItem: null,
          medianHoursToApprove: null,
          submissions: 0,
          findingsPerSubmission: null,
        },
      ],
      topItems: [
        {
          itemId: 'i1',
          title: 't',
          format: 'caption',
          channel: 'instagram',
          hookType: null,
          goal: 'line_add',
          variantGroup: null,
          variantLabel: null,
          publishedOn: '2026-11-20',
          sessions: 10,
          keyEvents: 1,
          metaLeads: 0,
          leads: 1,
          revenue: [{ currency: 'THB', minor: 100 }],
          score: 0.8,
        },
      ],
      workingNow: [],
      stoppedWorking: {
        fatigued: [],
        fadingTrends: [
          { signalId: 's', topic: 't', state: 'faded', since: AT, lastObservedOn: '2026-11-01' },
        ],
      },
      abTests: [
        {
          variantGroup: 'g',
          window: null,
          variants: [],
          status: 'insufficient',
          winner: null,
          reason: 'single_variant',
        },
        {
          variantGroup: 'h',
          window: { from: 'a', to: 'b' },
          variants: [],
          status: 'winner',
          winner: 'a',
          reason: 'clear_winner',
        },
      ],
      itemsOnFadingTrends: [
        {
          itemId: 'i2',
          title: 'x',
          status: 'draft',
          trends: [
            { signalId: 's', topic: 't', state: 'faded', since: AT, lastObservedOn: '2026-11-01' },
          ],
        },
      ],
      quality: {
        firstDecisions: 2,
        firstPassRate: 0.5,
        firstApprovals: 1,
        revisionsPerItem: 1,
        medianHoursToApprove: 24,
        submissions: 3,
        findingsPerSubmission: 0.33,
      },
    };
    const dto = toScorecardDto(card);
    expect(dto.weeks[0]).toEqual({
      week: '2026-11-30',
      published: 0,
      sessions: 0,
      leads: 0,
      firstDecisions: 0,
      firstApprovals: 0,
      submissions: 0,
    });
    expect(dto.topItems[0]).toMatchObject({ goal: 'line_add' });
    expect(dto.topItems[0]).not.toHaveProperty('hookType');
    expect(dto.abTests[0]).not.toHaveProperty('window');
    expect(dto.abTests[1]).toMatchObject({ winner: 'a', window: { from: 'a', to: 'b' } });
    expect(dto.stoppedWorking.fadingTrends[0]?.since).toBe(AT.toISOString());
    expect(dto.itemsOnFadingTrends[0]?.trends[0]?.since).toBe(AT.toISOString());
    expect(dto.quality).toMatchObject({ firstPassRate: 0.5, medianHoursToApprove: 24 });
  });
});

describe('createGrowthAdapter', () => {
  function service() {
    const mocks = {
      listTrends: vi.fn().mockResolvedValue(ok([signal])),
      recordSignal: vi.fn().mockResolvedValue(ok({ signal, created: true })),
      setSignalStatus: vi.fn().mockResolvedValue(ok(signal)),
      scorecard: vi.fn().mockResolvedValue(err(new AppError('NOT_FOUND', 'Brand not found'))),
      listLessons: vi.fn().mockResolvedValue(ok([lesson])),
      proposeLesson: vi.fn().mockResolvedValue(ok(lesson)),
      decideLesson: vi.fn().mockResolvedValue(ok(lesson)),
      proposeRetirement: vi.fn().mockResolvedValue(ok(lesson)),
      getSettings: vi.fn().mockResolvedValue(
        ok({
          landingPages: { default: null, line_add: null, booking_request: null, b2b_quote: null },
          halfLifeWeeks: 6,
          staleAfterWeeks: 8,
        }),
      ),
      updateSettings: vi.fn().mockResolvedValue(
        ok({
          landingPages: {
            default: 'https://b.example/',
            line_add: null,
            booking_request: null,
            b2b_quote: null,
          },
          halfLifeWeeks: 4,
          staleAfterWeeks: 8,
        }),
      ),
      unknownSignals: vi.fn().mockResolvedValue(['x']),
    };
    return { mocks, fake: mocks as unknown as GrowthService };
  }
  const ref = { tenantId: TENANT, brandId: BRAND };
  const user = { type: 'user', id: MEMBER_ID };

  it('acts as the signed-in user on every call', async () => {
    const { mocks, fake } = service();
    const adapter = createGrowthAdapter(fake);
    expect(await adapter.listTrends(SCOPE, BRAND, { limit: 5 })).toMatchObject({
      ok: true,
      value: [{ id: signal.id }],
    });
    expect(
      await adapter.recordSignal(SCOPE, BRAND, {
        topic: 't',
        summary: 's',
        sourceType: 'news',
        sourceUrl: 'https://n.example/',
        metricText: 'm',
        observedOn: '2026-12-01',
      }),
    ).toMatchObject({
      ok: true,
      value: { created: true, signal: { id: signal.id } },
    });
    expect(mocks.recordSignal).toHaveBeenCalledWith(
      ref,
      expect.objectContaining({ topic: 't' }),
      user,
    );
    await adapter.setSignalStatus(SCOPE, BRAND, signal.id, 'used');
    expect(mocks.setSignalStatus).toHaveBeenCalledWith(ref, signal.id, 'used', user);
    expect(await adapter.scorecard(SCOPE, BRAND, 12)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await adapter.listLessons(SCOPE, BRAND, { limit: 5 })).toMatchObject({
      ok: true,
      value: [{ id: lesson.id }],
    });
    await adapter.proposeLesson(SCOPE, BRAND, {
      statement: 's',
      area: 'hook',
      metric: 'leads_per_item',
      direction: 'higher',
      scope: {},
      evidence: {},
      evidenceFrom: 'a',
      evidenceTo: 'b',
    });
    expect(mocks.proposeLesson).toHaveBeenCalledWith(
      ref,
      expect.objectContaining({ statement: 's' }),
      user,
    );
    await adapter.decideLesson(SCOPE, BRAND, lesson.id, 'reject', 'note');
    expect(mocks.decideLesson).toHaveBeenCalledWith(ref, lesson.id, 'reject', MEMBER_ID, 'note');
    await adapter.proposeRetirement(SCOPE, BRAND, lesson.id);
    expect(mocks.proposeRetirement).toHaveBeenCalledWith(ref, lesson.id, user);
    expect(await adapter.getSettings(SCOPE, BRAND)).toMatchObject({
      ok: true,
      value: { halfLifeWeeks: 6 },
    });
    expect(await adapter.updateSettings(SCOPE, BRAND, { halfLifeWeeks: 4 })).toMatchObject({
      ok: true,
      value: { halfLifeWeeks: 4, landingPages: { default: 'https://b.example/' } },
    });
    expect(mocks.updateSettings).toHaveBeenCalledWith(ref, { halfLifeWeeks: 4 }, user);
  });

  it('answers the content brief check and the landing pages for tracking links', async () => {
    const { mocks, fake } = service();
    expect(await createTrendSignalCheck(fake).unknownSignals(ref, ['x'])).toEqual(['x']);
    const pages = createLandingPageSource(fake);
    expect(await pages.landingPages(ref)).toMatchObject({ default: null });
    mocks.getSettings.mockResolvedValueOnce(err(new AppError('NOT_FOUND', 'Brand not found')));
    expect(await pages.landingPages(ref)).toBeNull();
    mocks.getSettings.mockResolvedValueOnce(err(new AppError('INTERNAL', 'db down')));
    await expect(pages.landingPages(ref)).rejects.toThrow('db down');
  });
});
