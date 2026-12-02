// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GrowthScorecard, Lesson, TrendSignal } from '../server/api/growth-client';
import {
  abReasonLabel,
  dimensionLabel,
  lessonStatusLabel,
  sourceTypeLabel,
  trendStateLabel,
} from './growth-labels';
import {
  AbTests,
  dimensionValue,
  FadingTrendItems,
  figure,
  percent,
  Playbook,
  QualitySummary,
  ScorecardNote,
  ScorecardWeeks,
  StoppedWorking,
  TopItems,
  TrendBoard,
  WorkingNowList,
} from './growth-view';

afterEach(cleanup);

/** The table row at an index (0 is the header). */
function row(index: number): HTMLElement {
  const found = screen.getAllByRole('row')[index];
  if (found === undefined) throw new Error(`no row ${String(index)}`);
  return found;
}

/** The object without the named keys (exactOptionalPropertyTypes: absent, not undefined). */
function without<T extends object, K extends keyof T>(value: T, ...keys: readonly K[]): Omit<T, K> {
  const copy: Partial<T> = { ...value };
  for (const key of keys) Reflect.deleteProperty(copy, key);
  return copy as Omit<T, K>;
}

const B = '01938f3e-0000-7000-8000-000000000002';
const ITEM = '01938f3e-0000-7000-8000-0000000000c1';
const href = (id: string) => `/content/${id}`;

function signal(overrides: Partial<TrendSignal> = {}): TrendSignal {
  return {
    id: '01938f3e-0000-7000-8000-0000000000d2',
    brandId: B,
    sourceType: 'youtube',
    topic: 'Sound bath ช่วงปีใหม่',
    summary: 'คลิปยอดวิวสูงขึ้น',
    sourceUrl: 'https://www.youtube.com/results?search_query=sound+bath',
    relatedOffer: 'Sound bath at home',
    status: 'new',
    state: 'rising',
    momentum: 57,
    peakMomentum: 60,
    stateChangedAt: '2026-12-02T03:00:00.000Z',
    firstObservedOn: '2026-12-01',
    lastObservedOn: '2026-12-02',
    observationCount: 2,
    createdBy: { type: 'agent', id: 'chat' },
    createdAt: '2026-12-02T03:00:00.000Z',
    updatedAt: '2026-12-02T03:00:00.000Z',
    ...overrides,
  };
}

const evaluation = {
  outcome: 'holds' as const,
  from: '2026-11-01',
  to: '2026-11-30',
  scopeItems: 3,
  otherItems: 4,
  scopeValue: 7,
  otherValue: 1.75,
};

function lesson(overrides: Partial<Lesson> = {}): Lesson {
  return {
    id: '01938f3e-0000-7000-8000-0000000000d3',
    brandId: B,
    statement: 'Reels ที่เปิดด้วยคำถามได้ลีดมากกว่า',
    area: 'hook',
    metric: 'leads_per_item',
    direction: 'higher',
    scope: {
      format: 'reel_script',
      hookType: 'question',
      audience: 'b2c',
      goal: 'line_add',
      channel: 'tiktok',
    },
    evidence: { itemIds: [], metricDeltas: [], reviewerComments: 2 },
    evidenceFrom: '2026-11-01',
    evidenceTo: '2026-11-30',
    evaluation,
    status: 'approved',
    lastConfirmedAt: '2026-12-01T03:00:00.000Z',
    createdBy: { type: 'agent', id: 'chat' },
    createdAt: '2026-12-02T03:00:00.000Z',
    updatedAt: '2026-12-02T03:00:00.000Z',
    ...overrides,
  };
}

const TOP_ITEM: GrowthScorecard['topItems'][number] = {
  itemId: ITEM,
  title: 'Reel ปีใหม่',
  format: 'reel_script',
  channel: 'tiktok',
  hookType: 'question',
  goal: 'line_add',
  variantGroup: 'ny',
  variantLabel: 'a',
  publishedOn: '2026-11-25',
  sessions: 200,
  keyEvents: 5,
  metaLeads: 2,
  leads: 7,
  revenue: [],
  score: 6.5,
};

const CARD: GrowthScorecard = {
  generatedAt: '2026-12-02T03:00:00.000Z',
  today: '2026-12-02',
  halfLifeWeeks: 6,
  attributionDays: 30,
  weeks: [
    {
      week: '2026-11-23',
      published: 4,
      sessions: 800,
      leads: 12,
      leadsPerPublished: 3,
      firstDecisions: 2,
      firstPassRate: 0.5,
      firstApprovals: 2,
      revisionsPerItem: 0.5,
      medianHoursToApprove: 36,
      submissions: 5,
      findingsPerSubmission: 1.2,
    },
    {
      week: '2026-11-30',
      published: 0,
      sessions: 0,
      leads: 0,
      firstDecisions: 0,
      firstApprovals: 0,
      submissions: 0,
    },
  ],
  topItems: [TOP_ITEM],
  workingNow: [
    {
      dimension: 'format',
      value: 'reel_script',
      items: 3,
      leads: 21,
      score: 6.2,
      latestPublishedOn: '2026-11-25',
    },
    {
      dimension: 'channel',
      value: 'tiktok',
      items: 3,
      leads: 21,
      score: 6.2,
      latestPublishedOn: '2026-11-25',
    },
  ],
  stoppedWorking: {
    fatigued: [
      {
        dimension: 'hookType',
        value: 'story',
        recentItems: 3,
        baselineItems: 4,
        recentLeadsPerItem: 0.5,
        baselineLeadsPerItem: 3,
        since: '2026-10-29',
      },
      {
        dimension: 'topic',
        value: 'นอนไม่หลับ',
        recentItems: 3,
        baselineItems: 3,
        recentLeadsPerItem: 0,
        baselineLeadsPerItem: 2,
        since: '2026-10-29',
      },
    ],
    fadingTrends: [
      {
        signalId: 's1',
        topic: 'ฮาโลวีน',
        state: 'faded',
        since: '2026-11-20T03:00:00.000Z',
        lastObservedOn: '2026-11-01',
      },
    ],
  },
  abTests: [
    {
      variantGroup: 'ny',
      window: { from: '2026-11-25', to: '2026-12-01' },
      variants: [
        { label: 'a', itemId: ITEM, sessions: 500, leads: 50, rate: 0.1 },
        { label: 'b', itemId: 'x', sessions: 500, leads: 10, rate: 0.02 },
      ],
      status: 'winner',
      winner: 'a',
      reason: 'clear_winner',
    },
    { variantGroup: 'solo', variants: [], status: 'insufficient', reason: 'single_variant' },
  ],
  itemsOnFadingTrends: [
    {
      itemId: ITEM,
      title: 'ร่างฮาโลวีน',
      status: 'draft',
      trends: [
        {
          signalId: 's1',
          topic: 'ฮาโลวีน',
          state: 'faded',
          since: '2026-11-20T03:00:00.000Z',
          lastObservedOn: '2026-11-01',
        },
      ],
    },
  ],
  quality: {
    firstDecisions: 2,
    firstPassRate: 0.5,
    firstApprovals: 2,
    revisionsPerItem: 0.5,
    submissions: 5,
  },
};

describe('formatting helpers and labels', () => {
  it('formats shares and figures, absent as "-"', () => {
    expect(percent(0.456)).toBe('46%');
    expect(percent(undefined)).toBe('-');
    expect(figure(1.234)).toBe('1.23');
    expect(figure(undefined)).toBe('-');
    expect(dimensionValue('format', 'reel_script')).toBe('สคริปต์ Reel / คลิปสั้น');
    expect(dimensionValue('hookType', 'myth')).toBe('แก้ความเชื่อผิด');
    expect(dimensionValue('channel', 'line')).toBe('LINE OA');
    expect(dimensionValue('topic', 'นอนดึก')).toBe('นอนดึก');
  });

  it('names states, sources and statuses in Thai and shows unknown values as they are', () => {
    expect(trendStateLabel('declining')).toBe('กำลังลง');
    expect(sourceTypeLabel('search_console_rising')).toBe('คำค้นที่กำลังขึ้น (Search Console)');
    expect(lessonStatusLabel('stale')).toBe('ล้าสมัย');
    expect(dimensionLabel('topic')).toBe('หัวข้อ');
    expect(abReasonLabel('too_few_leads')).toBe('ทั้งกลุ่มต้องมีลีดอย่างน้อย 10');
    expect(abReasonLabel('new_reason')).toBe('new_reason');
    expect(trendStateLabel('unknown')).toBe('unknown');
  });
});

describe('TrendBoard', () => {
  it('lists signals with their state, momentum, source and actions', () => {
    render(
      <TrendBoard
        signals={[
          signal(),
          {
            ...without(signal(), 'sourceUrl', 'relatedOffer'),
            id: '01938f3e-0000-7000-8000-0000000000d4',
            sourceType: 'search_console_rising',
            topic: 'sound bath ใกล้ฉัน',
            state: 'faded',
            status: 'used',
          },
        ]}
        actions={(entry) => <button type="button">act {entry.topic}</button>}
      />,
    );
    expect(within(row(1)).getByText('กำลังขึ้น')).toBeTruthy();
    expect(within(row(1)).getByRole('link', { name: 'YouTube' })).toHaveProperty(
      'href',
      'https://www.youtube.com/results?search_query=sound+bath',
    );
    expect(within(row(1)).getByText(/เกี่ยวกับ: Sound bath at home/)).toBeTruthy();
    expect(within(row(2)).getByText('หมดกระแส')).toBeTruthy();
    expect(within(row(2)).getByText('ใช้แล้ว')).toBeTruthy();
    expect(within(row(2)).queryByRole('link')).toBeNull();
    expect(screen.getByRole('button', { name: 'act sound bath ใกล้ฉัน' })).toBeTruthy();
  });

  it('explains an empty board, and has no action column without actions', () => {
    const { unmount } = render(<TrendBoard signals={[]} />);
    expect(screen.getByText(/ยังไม่มีเทรนด์/)).toBeTruthy();
    unmount();
    render(<TrendBoard signals={[signal()]} />);
    expect(screen.queryByText('ทำอะไรต่อ')).toBeNull();
  });
});

describe('the scorecard', () => {
  it('shows the weekly trend with absent figures as "-"', () => {
    render(<ScorecardWeeks weeks={CARD.weeks} />);
    expect(within(row(1)).getByText('50%')).toBeTruthy();
    expect(within(row(1)).getByText('36')).toBeTruthy();
    expect(within(row(2)).getAllByText('-')).toHaveLength(5);
  });

  it('links the top items and explains when there are none', () => {
    const { unmount } = render(<TopItems items={CARD.topItems} itemHref={href} />);
    expect(screen.getByRole('link', { name: 'Reel ปีใหม่' })).toHaveProperty(
      'href',
      expect.stringContaining(`/content/${ITEM}`) as string,
    );
    expect(screen.getByText(/A\/B ny\/a/)).toBeTruthy();
    expect(screen.getByText('เพิ่มเพื่อน LINE')).toBeTruthy();
    unmount();
    render(
      <TopItems items={[without(TOP_ITEM, 'hookType', 'goal', 'variantGroup')]} itemHref={href} />,
    );
    expect(screen.getByText('-')).toBeTruthy();
    cleanup();
    render(<TopItems items={[]} itemHref={href} />);
    expect(screen.getByText(/ยังไม่มีผลที่นับกลับมาได้/)).toBeTruthy();
  });

  it('shows what works now and what stopped working, with dates', () => {
    render(<WorkingNowList ranked={CARD.workingNow} />);
    expect(screen.getByText('สคริปต์ Reel / คลิปสั้น')).toBeTruthy();
    expect(screen.getByText('TikTok')).toBeTruthy();
    cleanup();
    render(
      <StoppedWorking
        fatigued={CARD.stoppedWorking.fatigued}
        fadingTrends={CARD.stoppedWorking.fadingTrends}
      />,
    );
    expect(screen.getByText('เล่าเรื่อง')).toBeTruthy();
    expect(screen.getByText('นอนไม่หลับ')).toBeTruthy();
    expect(screen.getByText('ฮาโลวีน')).toBeTruthy();
    expect(screen.getAllByText('ล้า')).toHaveLength(2);
    cleanup();
    render(<StoppedWorking fatigued={[]} fadingTrends={[]} />);
    expect(screen.getByText('ยังไม่พบสิ่งที่หยุดได้ผล')).toBeTruthy();
    cleanup();
    render(<WorkingNowList ranked={[]} />);
    expect(screen.getByText(/ยังไม่มีรูปแบบ/)).toBeTruthy();
  });

  it('shows the A/B tests, the flagged items, the quality and the note', () => {
    render(<AbTests tests={CARD.abTests} />);
    expect(screen.getByText(/เวอร์ชัน a ชนะ/)).toBeTruthy();
    expect(screen.getByText(/มีเวอร์ชันเดียว/)).toBeTruthy();
    expect(screen.getByText(/b: 500 เซสชัน · 10 ลีด · 2%/)).toBeTruthy();
    cleanup();
    render(<AbTests tests={[]} />);
    expect(screen.getByText(/ยังไม่มีการทดสอบ A\/B/)).toBeTruthy();
    cleanup();
    render(<FadingTrendItems items={CARD.itemsOnFadingTrends} itemHref={href} />);
    expect(screen.getByRole('link', { name: 'ร่างฮาโลวีน' })).toBeTruthy();
    expect(screen.getByText(/ฮาโลวีน \(หมดกระแส\)/)).toBeTruthy();
    cleanup();
    const { container } = render(<FadingTrendItems items={[]} itemHref={href} />);
    expect(container.textContent).toBe('');
    render(<QualitySummary quality={CARD.quality} halfLifeWeeks={6} />);
    expect(screen.getByText('50% (2 ชิ้น)')).toBeTruthy();
    expect(screen.getByText(/ครึ่งหนึ่ง/)).toBeTruthy();
    render(<ScorecardNote card={CARD} />);
    expect(screen.getByText(/แยกจากผลที่ทีมกรอกเอง/)).toBeTruthy();
  });
});

describe('Playbook', () => {
  it('puts what waits for a decision first, then lessons in use, stale ones and the history', () => {
    render(
      <Playbook
        lessons={[
          {
            ...without(lesson(), 'lastConfirmedAt'),
            id: 'a',
            status: 'proposed',
            pendingAction: 'adopt',
            statement: 'เสนอใหม่',
          },
          lesson({
            id: 'b',
            status: 'stale',
            pendingAction: 'retire',
            staleReason: 'effect_gone',
            staleSince: '2026-12-01T03:00:00.000Z',
            statement: 'เคยได้ผล',
          }),
          lesson({
            id: 'c',
            statement: 'ใช้อยู่',
            direction: 'lower',
            metric: 'first_pass_rate',
            scope: {},
          }),
          lesson({
            id: 'd',
            status: 'stale',
            staleReason: 'no_recent_evidence',
            staleSince: '2026-12-01T03:00:00.000Z',
            statement: 'ไม่มีข้อมูลใหม่',
          }),
          lesson({ id: 'e', status: 'retired', statement: 'เลิกแล้ว' }),
          lesson({
            id: 'f',
            status: 'rejected',
            statement: 'ไม่ผ่าน',
            evidence: { itemIds: [], metricDeltas: [], reviewerComments: 0 },
          }),
        ]}
        decide={(entry) => <button type="button">decide {entry.id}</button>}
        retire={(entry) => <button type="button">retire {entry.id}</button>}
      />,
    );
    const headings = screen.getAllByRole('heading').map((heading) => heading.textContent);
    expect(headings).toEqual(['รอตัดสินใจ', 'ใช้อยู่ตอนนี้', 'ล้าสมัย (ยังแสดงไว้ ไม่ควรใช้จนกว่าจะยืนยันใหม่)']);
    expect(screen.getByRole('button', { name: 'decide a' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'decide b' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'retire c' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'retire d' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'retire e' })).toBeNull();
    expect(screen.getByText('รอตัดสินใจเลิกใช้')).toBeTruthy();
    expect(screen.getByText(/ผลที่เคยเห็นไม่เกิดแล้ว/)).toBeTruthy();
    expect(screen.getByText(/ไม่มีข้อมูลใหม่พอ/)).toBeTruthy();
    expect(screen.getByText(/ประวัติ: ไม่อนุมัติและเลิกใช้แล้ว \(2\)/)).toBeTruthy();
    expect(screen.getAllByText(/ความเห็นผู้ตรวจ 2 ครั้ง/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/ยืนยันล่าสุด/).length).toBeGreaterThan(0);
    expect(document.getElementById('lesson-c')).not.toBeNull();
  });

  it('explains an empty playbook', () => {
    render(<Playbook lessons={[]} />);
    expect(screen.getByText(/ยังไม่มีบทเรียน/)).toBeTruthy();
  });
});
