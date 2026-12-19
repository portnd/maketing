// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChannelMover, MetricSummary } from '../server/api/client';
import { AllClear, CampaignCards, ChannelBars, MetricTiles } from './client-report';

afterEach(cleanup);

const metric = (overrides: Partial<MetricSummary>): MetricSummary => {
  const row: MetricSummary = {
    metric: 'sessions',
    thisWeek: 945,
    lastWeek: 749,
    changeVsLastWeekPct: 26.2,
    fourWeekAverage: 749,
    changeVsAveragePct: 26.2,
    ...overrides,
  };
  return row;
};

const pair = (thisWeek: number, lastWeek: number, changePct?: number) => ({
  thisWeek,
  lastWeek,
  ...(changePct === undefined ? {} : { changePct }),
});

describe('MetricTiles', () => {
  it('shows each figure as a tile with its change in words, leaving out one zero all along', () => {
    render(
      <MetricTiles
        metrics={[
          metric({}),
          metric({
            metric: 'search_clicks',
            thisWeek: 80,
            lastWeek: 98,
            changeVsLastWeekPct: -18.4,
          }),
          metric({
            metric: 'revenue',
            currency: 'THB',
            thisWeek: 0,
            lastWeek: 0,
            fourWeekAverage: 0,
          }),
        ]}
      />,
    );
    const tiles = screen.getAllByRole('listitem');
    expect(tiles).toHaveLength(2);
    const [first] = tiles;
    if (first === undefined) throw new Error('no tile');
    const visits = within(first);
    expect(visits.getByRole('heading', { name: 'คนเข้าเว็บ' })).toBeTruthy();
    expect(visits.getByText('945')).toBeTruthy();
    expect(visits.getByText('เพิ่มขึ้น').className).toContain('text-ok');
    expect(tiles[0]?.textContent).toContain('เพิ่มขึ้น26.2%');
    expect(tiles[1]?.textContent).toContain('ลดลง18.4%');
    expect(screen.queryByText('ยอดขายผ่านเว็บ')).toBeNull();
  });
});

describe('MetricTiles with nothing yet', () => {
  it('says the week has no figures instead of showing an empty space', () => {
    render(<MetricTiles metrics={[metric({ thisWeek: 0, lastWeek: 0, fourWeekAverage: 0 })]} />);
    expect(screen.queryByRole('listitem')).toBeNull();
    expect(screen.getByText('ยังไม่มีตัวเลขของสัปดาห์นี้')).toBeTruthy();
  });
});

describe('ChannelBars', () => {
  it('puts the busiest channel first, in Thai, with what it brought', () => {
    const channel = (name: string, sessions: number): ChannelMover => ({
      channel: name,
      currency: 'THB',
      sessions: pair(sessions, 100, 10),
      keyEvents: pair(name === 'Direct' ? 7 : 0, 0),
      revenueMinor: pair(0, 0),
    });
    render(<ChannelBars channels={[channel('Referral', 77), channel('Direct', 224)]} />);
    const names = screen.getAllByRole('heading').map((heading) => heading.textContent);
    expect(names).toEqual(['เข้าเว็บตรง', 'ลิงก์จากเว็บอื่น']);
    const [direct, referral] = screen.getAllByRole('listitem');
    expect(direct?.textContent).toContain('เป้าหมายบนเว็บ 7 ครั้ง');
    expect(referral?.textContent).not.toContain('เป้าหมายบนเว็บ');
    expect(referral?.textContent).not.toContain('ยอดขาย');
  });
});

describe('CampaignCards', () => {
  it('shows what each ad cost and brought, with spend neither good nor bad', () => {
    render(
      <CampaignCards
        campaigns={[
          {
            campaignId: 'c1',
            campaignName: 'ลายปีใหม่',
            adAccount: 'act_1',
            currency: 'THB',
            spendMinor: pair(150_000, 100_000, 50),
            leads: pair(12, 8, 50),
            purchases: pair(0, 0),
          },
        ]}
      />,
    );
    expect(screen.getByRole('heading', { name: 'ลายปีใหม่' })).toBeTruthy();
    expect(screen.getByText('ค่าโฆษณา')).toBeTruthy();
    expect(screen.getByText('1,500.00 THB')).toBeTruthy();
    const up = screen.getAllByText('เพิ่มขึ้น').map((word) => word.className);
    expect(up[0]).toContain('text-muted');
    expect(up[1]).toContain('text-ok');
  });
});

describe('AllClear', () => {
  it('says a quiet week plainly', () => {
    render(<AllClear />);
    expect(screen.getByText('สัปดาห์นี้ไม่มีอะไรผิดปกติ')).toBeTruthy();
  });
});
