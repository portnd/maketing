import { describe, expect, it } from 'vitest';
import type { MarketingDay, WeeklySummary } from '../api/client';
import {
  marketingDailyCsv,
  marketingDailyFileName,
  weeklySummaryCsv,
  weeklySummaryFileName,
} from './report-csv';

const BOM = '﻿';

const summary: WeeklySummary = {
  week: { start: '2026-11-23', end: '2026-11-29' },
  previousWeek: { start: '2026-11-16', end: '2026-11-22' },
  averageWeeks: { start: '2026-10-26', end: '2026-11-22' },
  complete: true,
  freshness: [],
  channels: [],
  campaigns: [],
  metrics: [
    {
      metric: 'search_clicks',
      thisWeek: 120,
      lastWeek: 100,
      changeVsLastWeekPct: 20,
      fourWeekAverage: 90.25,
      changeVsAveragePct: 32.96,
    },
    {
      metric: 'revenue',
      currency: 'THB',
      thisWeek: 1_500_050,
      lastWeek: 2_000_000,
      changeVsLastWeekPct: -24.9975,
      fourWeekAverage: 1_750_000.5,
    },
  ],
};

describe('weeklySummaryCsv', () => {
  it('writes one Thai row per metric, money in baht and changes to one decimal', () => {
    expect(weeklySummaryCsv(summary).split('\r\n')).toEqual([
      `${BOM}"ตัวชี้วัด","สกุลเงิน","สัปดาห์นี้","สัปดาห์ก่อน","เทียบสัปดาห์ก่อน (%)","เฉลี่ย 4 สัปดาห์","เทียบค่าเฉลี่ย (%)"`,
      '"คลิกจาก Google Search","","120","100","20","90.25","33"',
      '"รายได้ (GA4)","THB","15000.5","20000","-25","17500.01",""',
      '',
    ]);
  });

  it('writes just the header for a brand with nothing connected', () => {
    expect(weeklySummaryCsv({ ...summary, metrics: [] })).toBe(
      `${BOM}"ตัวชี้วัด","สกุลเงิน","สัปดาห์นี้","สัปดาห์ก่อน","เทียบสัปดาห์ก่อน (%)","เฉลี่ย 4 สัปดาห์","เทียบค่าเฉลี่ย (%)"\r\n`,
    );
  });

  it('names the file after the week', () => {
    expect(weeklySummaryFileName(summary)).toBe('weekly-summary_2026-11-23_2026-11-29.csv');
  });
});

describe('marketingDailyCsv', () => {
  const day = (overrides: Partial<MarketingDay>): MarketingDay => ({
    date: '2026-11-30',
    searchClicks: 10,
    searchImpressions: 400,
    sessions: 55,
    engagedSessions: 30,
    keyEvents: 3,
    revenueMinor: 0,
    ...overrides,
  });

  it('writes one row per day, revenue in the main unit with its currency', () => {
    const csv = marketingDailyCsv([
      day({ date: '2026-11-29' }),
      day({ date: '2026-11-30', revenueMinor: 350_000, currency: 'THB' }),
    ]);
    expect(csv.split('\r\n')).toEqual([
      `${BOM}"วันที่","คลิกจาก Google Search","การแสดงผลบน Google Search","เซสชัน","เซสชันที่มีส่วนร่วม","Key events","รายได้","สกุลเงิน"`,
      '"2026-11-29","10","400","55","30","3","0",""',
      '"2026-11-30","10","400","55","30","3","3500","THB"',
      '',
    ]);
  });

  it('never lets a value run as a formula', () => {
    // A currency code is validated by the API; this guards the file even if one were not.
    const csv = marketingDailyCsv([day({ currency: '=cmd|calc' })]);
    expect(csv).toContain(`"'=cmd|calc"`);
    expect(csv).not.toContain('",=');
  });

  it('names the file after the range', () => {
    expect(marketingDailyFileName({ from: '2026-11-01', to: '2026-11-30' })).toBe(
      'marketing-daily_2026-11-01_2026-11-30.csv',
    );
  });
});
