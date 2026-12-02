// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CampaignMover,
  ChannelMover,
  MetricSummary,
  SourceFreshness,
} from '../server/api/client';
import {
  CampaignMoversTable,
  Change,
  ChannelMoversTable,
  FreshnessList,
  WeeklyMetricsTable,
} from './weekly-report';

afterEach(cleanup);

const cells = (name: RegExp) =>
  within(screen.getByRole('row', { name }))
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

describe('WeeklyMetricsTable', () => {
  const metrics: MetricSummary[] = [
    {
      metric: 'sessions',
      thisWeek: 1200,
      lastWeek: 1000,
      fourWeekAverage: 1100,
      changeVsLastWeekPct: 20,
      changeVsAveragePct: 9.1,
    },
    {
      metric: 'meta_spend',
      currency: 'THB',
      thisWeek: 0,
      lastWeek: 125050,
      fourWeekAverage: 100000,
      changeVsLastWeekPct: -100,
      changeVsAveragePct: -100,
    },
    { metric: 'key_events', thisWeek: 3, lastWeek: 0, fourWeekAverage: 0 },
  ];

  it('shows each metric in Thai with its figures as the API gave them', () => {
    render(<WeeklyMetricsTable metrics={metrics} />);
    expect(cells(/เซสชันบนเว็บไซต์/)).toEqual(['1,200', '1,000', '+20%', '1,100', '+9.1%']);
    expect(cells(/ค่าโฆษณา Meta/)).toEqual([
      '0.00 THB',
      '1,250.50 THB',
      '-100%',
      '1,000.00 THB',
      '-100%',
    ]);
    expect(cells(/Key events/)).toEqual(['3', '0', '-', '0', '-']);
  });
});

describe('Change', () => {
  it.each([
    [12, 'text-emerald-700'],
    [-3, 'text-red-700'],
    [0, 'text-slate-500'],
    [undefined, 'text-slate-500'],
  ])('colours %s', (pct, tone) => {
    const { container } = render(<Change pct={pct} />);
    expect(container.firstElementChild?.className).toBe(tone);
  });
});

describe('movers', () => {
  it('lists channels with this week, last week and the change', () => {
    const channels: ChannelMover[] = [
      {
        channel: 'Organic Search',
        currency: 'THB',
        sessions: { thisWeek: 80, lastWeek: 60, changePct: 33.3 },
        keyEvents: { thisWeek: 2, lastWeek: 0 },
        revenueMinor: { thisWeek: 450000, lastWeek: 0 },
      },
    ];
    render(<ChannelMoversTable channels={channels} />);
    expect(cells(/Organic Search/)).toEqual([
      '80จาก 60 · +33.3%',
      '2จาก 0 · -',
      '4,500.00 THBจาก 0.00 THB · -',
    ]);
  });

  it('lists campaigns with their ad account; the name is shown as text, never markup', () => {
    const campaigns: CampaignMover[] = [
      {
        adAccount: 'act_42',
        campaignId: '1',
        campaignName: '<b>Sound bath</b>',
        currency: 'THB',
        spendMinor: { thisWeek: 0, lastWeek: 50000, changePct: -100 },
        leads: { thisWeek: 0, lastWeek: 4, changePct: -100 },
        purchases: { thisWeek: 1, lastWeek: 1, changePct: 0 },
      },
    ];
    const { container } = render(<CampaignMoversTable campaigns={campaigns} />);
    expect(screen.getByRole('rowheader').textContent).toBe('<b>Sound bath</b>act_42');
    expect(container.querySelector('b')).toBeNull();
    expect(cells(/Sound bath/)).toEqual([
      '0.00 THBจาก 500.00 THB · -100%',
      '0จาก 4 · -100%',
      '1จาก 1 · 0%',
    ]);
  });
});

describe('FreshnessList', () => {
  it('marks a source that stops before the week ends and one that has no data yet', () => {
    const freshness: SourceFreshness[] = [
      {
        provider: 'ga4',
        account: 'properties/1',
        status: 'active',
        syncedThrough: '2026-11-29',
        lastSyncedAt: '2026-11-30T01:00:00Z',
        lagging: false,
      },
      {
        provider: 'meta_ads',
        account: 'act_42',
        status: 'needs_attention',
        lagging: true,
      },
    ];
    render(<FreshnessList freshness={freshness} />);
    const items = screen.getAllByRole('listitem');
    expect(items[0]?.textContent).toBe('Google Analytics 4properties/1ข้อมูลถึง 29 พ.ย. 2569');
    expect(items[1]?.textContent).toBe('Meta Adsact_42ต้องแก้สิทธิ์การเข้าถึงยังไม่มีข้อมูล');
    expect(screen.getByText('ยังไม่มีข้อมูล').className).toContain('amber');
  });
});
