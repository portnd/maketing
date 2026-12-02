import type { TenantId } from '@agency-os/kernel';
import type { BrandId } from '../domain/connection.js';
import type { LocalDate } from '../domain/local-date.js';
import type { BrandRef } from './connections-service.js';

/**
 * Owned-data reads for the Growth Content Loop (ADR 0040): aggregates only, never personal data.
 * The rules (what is rising, which campaign is which item) live in modules/growth; this module
 * only sums its own warehouse tables.
 */

/** Days in the "recent" Search Console window, ending on the latest synced day. */
export const RECENT_QUERY_DAYS = 7;
/** Days in the baseline window just before it (four weeks). */
export const BASELINE_QUERY_DAYS = 28;
/** UTM campaigns of content items start with this (ct-<12 hex>). */
export const CONTENT_CAMPAIGN_PREFIX = 'ct-';

/** A search query's impressions and clicks in the recent and the baseline window. */
export interface QueryWindowTotals {
  readonly query: string;
  readonly recentImpressions: number;
  readonly recentClicks: number;
  readonly baselineImpressions: number;
  readonly baselineClicks: number;
}

/** GA4 sessions, key events and revenue for one UTM campaign on one day. */
export interface CampaignDayTotals {
  readonly date: LocalDate;
  /** As GA4 reports it (lower-cased here, since UTM values are matched case-insensitively). */
  readonly campaign: string;
  readonly sessions: number;
  readonly keyEvents: number;
  readonly revenueMinor: number;
  readonly currency: string;
}

/** Meta Ads leads and spend for one campaign on one day. */
export interface MetaCampaignDayTotals {
  readonly date: LocalDate;
  readonly campaignName: string;
  readonly leads: number;
  readonly spendMinor: number;
  readonly currency: string;
}

/** A brand with an active Search Console connection, and the latest day all of them synced. */
export interface SearchConsoleBrand {
  readonly brandId: BrandId;
  readonly syncedThrough: LocalDate;
}

export interface GrowthDataStore {
  /** Brands of the tenant with an active, synced Search Console connection. */
  searchConsoleBrands(tenantId: TenantId): Promise<readonly SearchConsoleBrand[]>;
  /**
   * Per query: impressions and clicks over the {@link RECENT_QUERY_DAYS} days ending on `end`
   * and the {@link BASELINE_QUERY_DAYS} days before. With `queries`, only those (lower-cased);
   * otherwise queries with at least `minRecentImpressions` recent impressions, most seen first.
   */
  searchQueryWindows(
    ref: BrandRef,
    query: {
      readonly end: LocalDate;
      readonly minRecentImpressions: number;
      readonly queries?: readonly string[];
      readonly limit: number;
    },
  ): Promise<readonly QueryWindowTotals[]>;
  /** GA4 days whose campaign starts with {@link CONTENT_CAMPAIGN_PREFIX}, from–to inclusive. */
  contentCampaignDays(
    ref: BrandRef,
    range: { readonly from: LocalDate; readonly to: LocalDate },
    limit: number,
  ): Promise<readonly CampaignDayTotals[]>;
  /** Meta Ads days whose campaign name contains {@link CONTENT_CAMPAIGN_PREFIX}. */
  metaCampaignDays(
    ref: BrandRef,
    range: { readonly from: LocalDate; readonly to: LocalDate },
    limit: number,
  ): Promise<readonly MetaCampaignDayTotals[]>;
}
