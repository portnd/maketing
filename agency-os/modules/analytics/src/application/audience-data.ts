import type { LocalDate } from '../domain/local-date.js';
import type { BrandRef } from './connections-service.js';

/**
 * Owned-audience reads for the insight module (ADR 0035 §2): sums of the warehouse's own tables
 * over a date range, never a row about a person. The summaries (themes, intents, small-group
 * merging) live in modules/insight; this module only aggregates.
 */

export interface DateRange {
  readonly from: LocalDate;
  readonly to: LocalDate;
}

/** A Search Console query's impressions and clicks over the range. */
export interface QueryTotals {
  readonly query: string;
  readonly impressions: number;
  readonly clicks: number;
}

/** GA4 sessions and key events for one value of one dimension over the range. */
export interface DimensionTotals {
  readonly value: string;
  readonly sessions: number;
  readonly keyEvents: number;
}

export interface Ga4Breakdown {
  readonly channels: readonly DimensionTotals[];
  readonly devices: readonly DimensionTotals[];
  readonly landingPages: readonly DimensionTotals[];
}

/** One Meta campaign's totals over the range (per currency). */
export interface CampaignTotals {
  readonly campaignName: string;
  readonly impressions: number;
  readonly clicks: number;
  readonly leads: number;
  readonly spendMinor: number;
  readonly currency: string;
}

export interface AudienceDataStore {
  /** Queries by impressions (lower-cased, summed across pages, countries and devices). */
  searchQueries(ref: BrandRef, range: DateRange, limit: number): Promise<readonly QueryTotals[]>;
  /** Sessions and key events per channel group, device and landing page, most sessions first. */
  ga4Breakdown(ref: BrandRef, range: DateRange, limit: number): Promise<Ga4Breakdown>;
  /** Meta campaigns by spend. */
  metaCampaigns(ref: BrandRef, range: DateRange, limit: number): Promise<readonly CampaignTotals[]>;
}
