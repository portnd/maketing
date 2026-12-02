import { metricLabel } from '../../ui/labels';
import type { MarketingDay, WeeklySummary } from '../api/client';
import { csvDocument } from '../csv';
import { toMajorUnits } from '../money';
import type { DateRange } from './view';

/**
 * The portal's report downloads (ADR 0039), built in the console from the API's figures. Money
 * is in the currency's main unit (baht, not satang) and changes are percentages to one decimal,
 * and metric names are the page's own, so the file reads like the page; nothing is recomputed.
 */

const WEEKLY_HEADER = [
  'ตัวชี้วัด',
  'สกุลเงิน',
  'สัปดาห์นี้',
  'สัปดาห์ก่อน',
  'เทียบสัปดาห์ก่อน (%)',
  'เฉลี่ย 4 สัปดาห์',
  'เทียบค่าเฉลี่ย (%)',
];

const DAILY_HEADER = [
  'วันที่',
  'คลิกจาก Google Search',
  'การแสดงผลบน Google Search',
  'เซสชัน',
  'เซสชันที่มีส่วนร่วม',
  'Key events',
  'รายได้',
  'สกุลเงิน',
];

/** A percentage to one decimal; blank when there is nothing to compare. */
function percent(value: number | undefined): string | number {
  return value === undefined ? '' : Math.round(value * 10) / 10;
}

/** Counts as they are; money in the main unit, an average rounded to the smallest coin first. */
function amount(value: number, currency: string | undefined): number {
  return currency === undefined ? value : toMajorUnits(Math.round(value), currency);
}

/** The week's metrics, one row each, in the API's order. */
export function weeklySummaryCsv(summary: WeeklySummary): string {
  const rows = summary.metrics.map((row) => [
    metricLabel(row.metric),
    row.currency ?? '',
    amount(row.thisWeek, row.currency),
    amount(row.lastWeek, row.currency),
    percent(row.changeVsLastWeekPct),
    amount(row.fourWeekAverage, row.currency),
    percent(row.changeVsAveragePct),
  ]);
  return csvDocument(WEEKLY_HEADER, rows);
}

export function weeklySummaryFileName(summary: WeeklySummary): string {
  return `weekly-summary_${summary.week.start}_${summary.week.end}.csv`;
}

/** One row per day with data, oldest first, as the API lists them. */
export function marketingDailyCsv(days: readonly MarketingDay[]): string {
  const rows = days.map((day) => [
    day.date,
    day.searchClicks,
    day.searchImpressions,
    day.sessions,
    day.engagedSessions,
    day.keyEvents,
    amount(day.revenueMinor, day.currency),
    day.currency ?? '',
  ]);
  return csvDocument(DAILY_HEADER, rows);
}

export function marketingDailyFileName(range: DateRange): string {
  return `marketing-daily_${range.from}_${range.to}.csv`;
}
