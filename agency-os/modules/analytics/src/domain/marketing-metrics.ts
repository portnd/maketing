import type { BrandId, Provider } from './connection.js';
import { minorUnitDigits } from './ga4.js';
import { addDays, daysBetween, maxDate, minDate, type LocalDate } from './local-date.js';

/**
 * The brand-level daily metrics the Reporting Engine watches (ADR 0032): totals per brand and day
 * across the brand's connections of one provider.
 */
export const MARKETING_METRICS = [
  'search_clicks',
  'search_impressions',
  'sessions',
  'key_events',
  'revenue',
  'meta_spend',
  'meta_leads',
  'meta_purchases',
] as const;

export type MarketingMetric = (typeof MARKETING_METRICS)[number];

export interface MetricDefinition {
  readonly provider: Provider;
  /** Counts, or money in the minor unit of a currency (satang, cents). */
  readonly unit: 'count' | 'money';
  /**
   * Below this absolute volume (on both the day and its baseline) nothing is flagged: on tiny
   * numbers a "+200 %" is three clicks instead of one. Money is in major units (baht, dollars)
   * and converted with the currency's minor-unit digits. At least 3, which the anomaly table's
   * direction check relies on (see anomaly-detection.ts).
   */
  readonly minVolume: number;
  /**
   * Extra settled days before a day is judged. Meta attributes leads and purchases to the day of
   * the ad click for days afterwards, so its newest days undercount conversions; judging them at
   * once would raise false drops.
   */
  readonly evaluationLagDays: number;
}

export const METRICS: Readonly<Record<MarketingMetric, MetricDefinition>> = {
  search_clicks: { provider: 'search_console', unit: 'count', minVolume: 20, evaluationLagDays: 0 },
  search_impressions: {
    provider: 'search_console',
    unit: 'count',
    minVolume: 200,
    evaluationLagDays: 0,
  },
  sessions: { provider: 'ga4', unit: 'count', minVolume: 20, evaluationLagDays: 0 },
  key_events: { provider: 'ga4', unit: 'count', minVolume: 5, evaluationLagDays: 0 },
  revenue: { provider: 'ga4', unit: 'money', minVolume: 1_000, evaluationLagDays: 0 },
  meta_spend: { provider: 'meta_ads', unit: 'money', minVolume: 300, evaluationLagDays: 0 },
  meta_leads: { provider: 'meta_ads', unit: 'count', minVolume: 5, evaluationLagDays: 2 },
  meta_purchases: { provider: 'meta_ads', unit: 'count', minVolume: 3, evaluationLagDays: 2 },
};

export function isMarketingMetric(value: string): value is MarketingMetric {
  return Object.hasOwn(METRICS, value);
}

/** The volume floor of a metric in its stored unit (minor units for money). */
export function minVolumeOf(metric: MarketingMetric, currency: string | null): number {
  const definition = METRICS[metric];
  if (definition.unit === 'count' || currency === null) return definition.minVolume;
  return definition.minVolume * 10 ** minorUnitDigits(currency);
}

/** One metric of one brand on one day, as summed by the warehouse. */
export interface MetricPoint {
  readonly brandId: BrandId;
  readonly metric: MarketingMetric;
  readonly date: LocalDate;
  readonly value: number;
  /** For money metrics; null for counts. */
  readonly currency: string | null;
}

/**
 * The days a brand's provider data is complete for: from the latest history start to the earliest
 * synced day of its active connections of that provider. A day inside it without a row had
 * nothing (zero); a day outside it is unknown.
 */
export interface Coverage {
  readonly brandId: BrandId;
  readonly provider: Provider;
  readonly from: LocalDate;
  readonly through: LocalDate;
}

/**
 * The coverage of each brand and provider from its active connections. A provider with a
 * connection that has not synced yet has no coverage: its totals would be missing that account.
 */
export function coverageOf(
  connections: readonly {
    readonly brandId: BrandId;
    readonly provider: Provider;
    readonly historyStart: LocalDate;
    readonly syncedThrough: LocalDate | null;
  }[],
): readonly Coverage[] {
  const groups = new Map<string, (typeof connections)[number][]>();
  for (const connection of connections) {
    const key = `${connection.brandId}|${connection.provider}`;
    groups.set(key, [...(groups.get(key) ?? []), connection]);
  }
  const coverage: Coverage[] = [];
  for (const group of groups.values()) {
    const [first] = group;
    if (first === undefined) continue;
    let from = first.historyStart;
    let through = first.syncedThrough;
    for (const connection of group) {
      from = maxDate(from, connection.historyStart);
      through =
        through === null || connection.syncedThrough === null
          ? null
          : minDate(through, connection.syncedThrough);
    }
    if (through !== null && from <= through) {
      coverage.push({ brandId: first.brandId, provider: first.provider, from, through });
    }
  }
  return coverage;
}

/** A metric's daily values over its coverage, zero-filled, oldest first. */
export interface MetricSeries {
  readonly brandId: BrandId;
  readonly metric: MarketingMetric;
  readonly currency: string | null;
  readonly from: LocalDate;
  readonly through: LocalDate;
  /** `values[i]` is the value on `from + i` days. */
  readonly values: readonly number[];
}

/**
 * Builds each brand's metric series inside its coverage and the window `[windowFrom, through]`.
 * A money metric reported in more than one currency is left out: amounts in different currencies
 * cannot be compared or summed.
 */
export function buildSeries(
  points: readonly MetricPoint[],
  coverage: readonly Coverage[],
  windowFrom: LocalDate,
): readonly MetricSeries[] {
  const series: MetricSeries[] = [];
  for (const covered of coverage) {
    const from = maxDate(covered.from, windowFrom);
    if (from > covered.through) continue;
    const length = daysBetween(from, covered.through) + 1;
    for (const metric of MARKETING_METRICS) {
      if (METRICS[metric].provider !== covered.provider) continue;
      const mine = points.filter(
        (point) =>
          point.brandId === covered.brandId &&
          point.metric === metric &&
          point.date >= from &&
          point.date <= covered.through,
      );
      const currencies = new Set(mine.map((point) => point.currency));
      if (currencies.size > 1) continue;
      const values = Array.from({ length }, () => 0);
      for (const point of mine) {
        const index = daysBetween(from, point.date);
        values[index] = (values[index] ?? 0) + point.value;
      }
      series.push({
        brandId: covered.brandId,
        metric,
        currency: mine[0]?.currency ?? null,
        from,
        through: covered.through,
        values,
      });
    }
  }
  return series;
}

/** The value of a series on `date`, or undefined outside it. */
export function valueOn(series: MetricSeries, date: LocalDate): number | undefined {
  if (date < series.from || date > series.through) return undefined;
  return series.values[daysBetween(series.from, date)];
}

/** `date` shifted by whole weeks (negative for earlier). */
export function weeksFrom(date: LocalDate, weeks: number): LocalDate {
  return addDays(date, weeks * 7);
}
