import { z } from 'zod';
import type { CurrencyProjection } from '../domain/budget-proposal.js';
import { PERFORMANCE_WINDOWS, type PerformanceView } from '../domain/performance.js';

/**
 * The JSON a proposal stores: its performance snapshot and its projections. Written by this
 * module from domain values, read back defensively all the same: a stored value that does not
 * parse is a bug, so it throws instead of reaching a person or a chat half-understood.
 */

const count = z.int().nonnegative();
const nullableCount = count.nullable();
const signed = z.int().nullable();
const isoDate = z.iso.date();
const currency = z.string().regex(/^[A-Z]{3}$/);

const periodMetrics = z.strictObject({
  spendMinor: count,
  leads: count,
  purchases: count,
  purchaseValueMinor: count,
  cplMinor: nullableCount,
  roasBp: nullableCount,
});

const trend = z.strictObject({
  spendBp: signed,
  leadsBp: signed,
  purchasesBp: signed,
  cplBp: signed,
  roasBp: signed,
});

const range = z.strictObject({ from: isoDate, to: isoDate });

const performanceViewSchema = z.strictObject({
  windowDays: z.literal(PERFORMANCE_WINDOWS),
  asOf: isoDate,
  current: range,
  previous: range,
  budgetMonth: z.strictObject({
    month: z.string().regex(/^\d{4}-\d{2}$/),
    remainingDays: z.int().min(1).max(31),
  }),
  campaigns: z.array(
    z.strictObject({
      campaignId: z.string().regex(/^[0-9]{1,30}$/),
      campaignName: z.string(),
      currency,
      current: periodMetrics,
      previous: periodMetrics,
      trend,
      averageDailySpendMinor: count,
    }),
  ),
  currencies: z.array(
    z.strictObject({
      currency,
      current: periodMetrics,
      previous: periodMetrics,
      trend,
      monthToDateSpendMinor: count,
    }),
  ),
  complete: z.boolean(),
});

const projectionsSchema = z.array(
  z.strictObject({
    currency,
    proposedDailyMinor: count,
    otherCampaignsDailyMinor: count,
    projectedDailyMinor: count,
    dailyCapMinor: nullableCount,
    monthToDateSpendMinor: count,
    remainingDays: z.int().min(1).max(31),
    projectedMonthlyMinor: count,
    monthlyCapMinor: nullableCount,
  }),
);

export function parseSnapshot(value: unknown): PerformanceView {
  const parsed = performanceViewSchema.safeParse(value);
  if (!parsed.success) throw new Error('Unexpected performance snapshot shape from database');
  return parsed.data;
}

export function parseProjections(value: unknown): CurrencyProjection[] {
  const parsed = projectionsSchema.safeParse(value);
  if (!parsed.success) throw new Error('Unexpected projections shape from database');
  return parsed.data;
}
