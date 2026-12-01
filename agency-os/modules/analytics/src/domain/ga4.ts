import { z } from 'zod';
import { parseLocalDate, type LocalDate } from './local-date.js';

/** One row of `analytics.ga4_daily`. */
export interface Ga4Fact {
  readonly date: LocalDate;
  readonly channelGroup: string;
  readonly source: string;
  readonly medium: string;
  readonly campaign: string;
  readonly landingPage: string;
  readonly device: string;
  readonly sessions: number;
  readonly totalUsers: number;
  readonly newUsers: number;
  readonly engagedSessions: number;
  readonly keyEvents: number;
  /** In the minor unit of `currency` (satang, cents). Negative after refunds. */
  readonly revenueMinor: number;
  readonly currency: string;
}

/** Requested in this order; the response headers are checked against it. Nine is GA4's limit. */
export const GA4_DIMENSIONS = [
  'date',
  'sessionDefaultChannelGroup',
  'sessionSource',
  'sessionMedium',
  'sessionCampaignName',
  'landingPage',
  'deviceCategory',
] as const;

export const GA4_METRICS = [
  'sessions',
  'totalUsers',
  'newUsers',
  'engagedSessions',
  'keyEvents',
  'totalRevenue',
] as const;

/** The largest page the Data API returns is 250,000 rows; smaller pages keep memory flat. */
export const GA4_PAGE_SIZE = 100_000;

const cell = z.object({ value: z.string() });
const header = z.object({ name: z.string() });

const reportSchema = z.object({
  dimensionHeaders: z.array(header).optional(),
  metricHeaders: z.array(header).optional(),
  rows: z
    .array(z.object({ dimensionValues: z.array(cell), metricValues: z.array(cell) }))
    .optional(),
  rowCount: z.number().int().nonnegative().optional(),
  metadata: z
    .object({
      currencyCode: z
        .string()
        .regex(/^[A-Z]{3}$/)
        .optional(),
    })
    .optional(),
});

export interface Ga4Page {
  readonly facts: readonly Ga4Fact[];
  /** Rows in the whole result, across pages. */
  readonly rowCount: number;
  /** Rows on this page. */
  readonly pageRows: number;
}

/** How many minor units a currency has (THB 2, JPY 0, KWD 3), per ISO 4217 via Intl. */
export function minorUnitDigits(currency: string): number {
  return (
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

const AMOUNT_CHARACTERS = '0123456789eE.+-';

/** A decimal amount as GA4 reports it ("1234.5") in minor units (123450), rounded half away. */
export function toMinorUnits(amount: string, currency: string): number | undefined {
  // Digits, sign, decimal point and exponent only (no hex, spaces, separators or words); Number
  // does the parsing and rejects anything malformed among those characters as NaN.
  if (amount === '' || amount.length > 40) return undefined;
  for (const character of amount) {
    if (!AMOUNT_CHARACTERS.includes(character)) return undefined;
  }
  const value = Number(amount) * 10 ** minorUnitDigits(currency);
  if (!Number.isFinite(value)) return undefined;
  const rounded = Math.sign(value) * Math.round(Math.abs(value));
  return Number.isSafeInteger(rounded) ? rounded : undefined;
}

function count(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

/** GA4's `date` dimension is YYYYMMDD. */
function ga4Date(value: string | undefined): LocalDate | undefined {
  if (value === undefined || !/^\d{8}$/.test(value)) return undefined;
  return parseLocalDate(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`);
}

const sameNames = (headers: readonly { name: string }[] | undefined, expected: readonly string[]) =>
  headers?.length === expected.length &&
  headers.every((item, index) => item.name === expected[index]);

/**
 * Maps one runReport page to facts. Anything outside the contract fails the whole page (and the
 * sync), never a silent partial day: unexpected headers or row shapes, non-integer counts,
 * unparseable revenue, a missing currency when there is revenue.
 */
export function parseGa4Report(
  body: unknown,
): { ok: true; page: Ga4Page } | { ok: false; reason: string } {
  const parsed = reportSchema.safeParse(body);
  if (!parsed.success) return { ok: false, reason: 'the report body is outside the contract' };
  const report = parsed.data;
  const rows = report.rows ?? [];
  if (rows.length === 0)
    return { ok: true, page: { facts: [], rowCount: report.rowCount ?? 0, pageRows: 0 } };
  if (
    !sameNames(report.dimensionHeaders, GA4_DIMENSIONS) ||
    !sameNames(report.metricHeaders, GA4_METRICS)
  ) {
    return { ok: false, reason: 'the report headers are not the requested dimensions and metrics' };
  }
  const currency = report.metadata?.currencyCode;
  if (currency === undefined) return { ok: false, reason: 'the report has no currency' };

  const facts: Ga4Fact[] = [];
  for (const [index, row] of rows.entries()) {
    const d = row.dimensionValues.map((item) => item.value);
    const m = row.metricValues.map((item) => item.value);
    const date = ga4Date(d[0]);
    const [sessions, totalUsers, newUsers, engagedSessions, keyEvents] = [
      m[0],
      m[1],
      m[2],
      m[3],
      m[4],
    ].map(count);
    const revenueMinor = m[5] === undefined ? undefined : toMinorUnits(m[5], currency);
    const labels = d.slice(1);
    if (
      date === undefined ||
      d.length !== GA4_DIMENSIONS.length ||
      m.length !== GA4_METRICS.length ||
      labels.some((label) => label.length === 0 || label.length > 2048) ||
      sessions === undefined ||
      totalUsers === undefined ||
      newUsers === undefined ||
      engagedSessions === undefined ||
      keyEvents === undefined ||
      revenueMinor === undefined
    ) {
      return { ok: false, reason: `row ${String(index)} is outside the contract` };
    }
    if (engagedSessions > sessions) {
      return { ok: false, reason: `row ${String(index)} has more engaged sessions than sessions` };
    }
    const [
      channelGroup = '',
      source = '',
      medium = '',
      campaign = '',
      landingPage = '',
      device = '',
    ] = labels;
    facts.push({
      date,
      channelGroup,
      source,
      medium,
      campaign,
      landingPage,
      device,
      sessions,
      totalUsers,
      newUsers,
      engagedSessions,
      keyEvents,
      revenueMinor,
      currency,
    });
  }
  return {
    ok: true,
    page: { facts, rowCount: report.rowCount ?? rows.length, pageRows: rows.length },
  };
}
