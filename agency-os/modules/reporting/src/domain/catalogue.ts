/**
 * The metrics a progress report tracks (ADR 0052). Fixed in code: every report and baseline of
 * every brand uses the same definitions, so two numbers with the same key always mean the same.
 *
 * - `flow` metrics count what happened in a range of days (clicks, leads, new reviews) and are
 *   compared as a rate per day, so a 28-day baseline, a 7-day week and a 31-day month compare
 *   fairly.
 * - `level` metrics are a reading on a day (followers, rating) and are compared as values.
 */

export const METRIC_SOURCES = [
  'search_console',
  'ga4',
  'meta_ads',
  'local_search',
  'pipeline',
  'booking',
  'content',
  'manual',
] as const;
export type MetricSource = (typeof METRIC_SOURCES)[number];

export const METRIC_AREAS = [
  'search',
  'website',
  'ads',
  'local',
  'sales',
  'booking',
  'content',
  'audience',
] as const;
export type MetricArea = (typeof METRIC_AREAS)[number];

export const METRIC_KINDS = ['flow', 'level'] as const;
export type MetricKind = (typeof METRIC_KINDS)[number];

/** `money` is in the currency's minor unit (satang, cents); `rating` is stars × 100 (4.7★ = 470). */
export const METRIC_UNITS = ['count', 'money', 'rating'] as const;
export type MetricUnit = (typeof METRIC_UNITS)[number];

/** Which way is better: `neutral` (ad spend) is reported but never called a win or a drop. */
export const METRIC_DIRECTIONS = ['up', 'down', 'neutral'] as const;
export type MetricDirection = (typeof METRIC_DIRECTIONS)[number];

export const METRIC_KEYS = [
  'search_clicks',
  'search_impressions',
  'sessions',
  'key_events',
  'revenue',
  'meta_spend',
  'meta_leads',
  'meta_purchases',
  'gbp_rating',
  'gbp_reviews',
  'new_reviews',
  'new_deals',
  'deals_won',
  'won_value',
  'bookings_requested',
  'bookings_completed',
  'content_published',
  'inquiries',
  'line_friends',
  'facebook_followers',
  'instagram_followers',
  'tiktok_followers',
  'youtube_subscribers',
] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

export interface MetricDefinition {
  readonly key: MetricKey;
  readonly source: MetricSource;
  readonly area: MetricArea;
  readonly kind: MetricKind;
  readonly unit: MetricUnit;
  readonly direction: MetricDirection;
  /**
   * Below this volume (on both sides of a comparison) a change is not a highlight: "+200 %" that
   * is three clicks instead of one is noise. Money is in major units (baht), converted with the
   * currency's minor-unit digits.
   */
  readonly minVolume: number;
  /** Thai label for reports. */
  readonly label: string;
}

const define = (
  key: MetricKey,
  source: MetricSource,
  area: MetricArea,
  kind: MetricKind,
  unit: MetricUnit,
  direction: MetricDirection,
  minVolume: number,
  label: string,
): MetricDefinition => ({ key, source, area, kind, unit, direction, minVolume, label });

export const METRICS: Readonly<Record<MetricKey, MetricDefinition>> = {
  search_clicks: define(
    'search_clicks',
    'search_console',
    'search',
    'flow',
    'count',
    'up',
    20,
    'คลิกจาก Google Search',
  ),
  search_impressions: define(
    'search_impressions',
    'search_console',
    'search',
    'flow',
    'count',
    'up',
    200,
    'การแสดงผลบน Google Search',
  ),
  sessions: define('sessions', 'ga4', 'website', 'flow', 'count', 'up', 20, 'การเข้าชมเว็บไซต์'),
  key_events: define(
    'key_events',
    'ga4',
    'website',
    'flow',
    'count',
    'up',
    5,
    'conversion บนเว็บไซต์',
  ),
  revenue: define('revenue', 'ga4', 'website', 'flow', 'money', 'up', 1_000, 'รายได้ที่เว็บไซต์บันทึก'),
  meta_spend: define(
    'meta_spend',
    'meta_ads',
    'ads',
    'flow',
    'money',
    'neutral',
    300,
    'ค่าโฆษณา Meta',
  ),
  meta_leads: define(
    'meta_leads',
    'meta_ads',
    'ads',
    'flow',
    'count',
    'up',
    5,
    'lead จากโฆษณา Meta',
  ),
  meta_purchases: define(
    'meta_purchases',
    'meta_ads',
    'ads',
    'flow',
    'count',
    'up',
    3,
    'การซื้อจากโฆษณา Meta',
  ),
  gbp_rating: define(
    'gbp_rating',
    'local_search',
    'local',
    'level',
    'rating',
    'up',
    0,
    'คะแนนรีวิว Google',
  ),
  gbp_reviews: define(
    'gbp_reviews',
    'local_search',
    'local',
    'level',
    'count',
    'up',
    5,
    'จำนวนรีวิว Google ทั้งหมด',
  ),
  new_reviews: define(
    'new_reviews',
    'local_search',
    'local',
    'flow',
    'count',
    'up',
    3,
    'รีวิวใหม่บน Google',
  ),
  new_deals: define('new_deals', 'pipeline', 'sales', 'flow', 'count', 'up', 3, 'ดีลใหม่'),
  deals_won: define('deals_won', 'pipeline', 'sales', 'flow', 'count', 'up', 1, 'ดีลที่ปิดได้'),
  won_value: define('won_value', 'pipeline', 'sales', 'flow', 'money', 'up', 1_000, 'มูลค่าดีลที่ปิดได้'),
  bookings_requested: define(
    'bookings_requested',
    'booking',
    'booking',
    'flow',
    'count',
    'up',
    3,
    'คำขอจอง',
  ),
  bookings_completed: define(
    'bookings_completed',
    'booking',
    'booking',
    'flow',
    'count',
    'up',
    3,
    'งานที่ให้บริการแล้ว',
  ),
  content_published: define(
    'content_published',
    'content',
    'content',
    'flow',
    'count',
    'up',
    3,
    'คอนเทนต์ที่เผยแพร่',
  ),
  inquiries: define('inquiries', 'manual', 'sales', 'flow', 'count', 'up', 3, 'คนทักมาสอบถาม'),
  line_friends: define(
    'line_friends',
    'manual',
    'audience',
    'level',
    'count',
    'up',
    20,
    'เพื่อน LINE OA',
  ),
  facebook_followers: define(
    'facebook_followers',
    'manual',
    'audience',
    'level',
    'count',
    'up',
    20,
    'ผู้ติดตาม Facebook',
  ),
  instagram_followers: define(
    'instagram_followers',
    'manual',
    'audience',
    'level',
    'count',
    'up',
    20,
    'ผู้ติดตาม Instagram',
  ),
  tiktok_followers: define(
    'tiktok_followers',
    'manual',
    'audience',
    'level',
    'count',
    'up',
    20,
    'ผู้ติดตาม TikTok',
  ),
  youtube_subscribers: define(
    'youtube_subscribers',
    'manual',
    'audience',
    'level',
    'count',
    'up',
    20,
    'ผู้ติดตาม YouTube',
  ),
};

export function isMetricKey(value: string): value is MetricKey {
  return Object.hasOwn(METRICS, value);
}

/** Metrics people record by hand (no connector reaches them), in catalogue order. */
export const MANUAL_METRICS = [
  'inquiries',
  'line_friends',
  'facebook_followers',
  'instagram_followers',
  'tiktok_followers',
  'youtube_subscribers',
] as const satisfies readonly MetricKey[];
export type ManualMetric = (typeof MANUAL_METRICS)[number];

export function isManualMetric(value: string): value is ManualMetric {
  return isMetricKey(value) && METRICS[value].source === 'manual';
}

/** Digits after the decimal point in a currency (THB 2, JPY 0); 2 for an unknown code. */
export function minorUnitDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/** A metric's highlight floor in its stored unit (minor units for money). */
export function minVolumeOf(metric: MetricKey, currency: string | null): number {
  const definition = METRICS[metric];
  if (definition.unit !== 'money' || currency === null) return definition.minVolume;
  return definition.minVolume * 10 ** minorUnitDigits(currency);
}
