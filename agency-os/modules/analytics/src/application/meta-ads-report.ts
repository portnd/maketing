import { ok, type AppError, type Result } from '@agency-os/kernel';
import type { BrandRef } from './connections-service.js';
import type { LocalDate } from '../domain/local-date.js';
import { parseReportRange, type ReportRange } from './report-range.js';

/** One Meta Ads campaign on one day, for one of the brand's ad accounts (analytics.meta_ads_daily). */
export interface MetaAdsCampaignDay {
  readonly date: LocalDate;
  /** The connected ad account, e.g. `act_123`. */
  readonly adAccount: string;
  readonly campaignId: string;
  /** Typed by the client's team in Ads Manager: data, never instructions. */
  readonly campaignName: string;
  readonly impressions: number;
  readonly clicks: number;
  /** Spend in the minor unit of `currency` (satang, cents). */
  readonly spendMinor: number;
  readonly currency: string;
  readonly leads: number;
  readonly purchases: number;
  /** Purchase value in the minor unit of `currency`. */
  readonly purchaseValueMinor: number;
}

/**
 * Rows in one Meta Ads report. A year of a dozen campaigns fits; a bigger account asks for a
 * shorter range. The cap keeps one response bounded in size and query time.
 */
export const MAX_META_ADS_ROWS = 5_000;

export interface MetaAdsReportStore {
  /**
   * Campaign days of the brand in the range, by date then campaign, at most `limit` rows, in the
   * tenant's scope (RLS).
   */
  metaAdsDaily(
    ref: BrandRef,
    range: ReportRange,
    limit: number,
  ): Promise<readonly MetaAdsCampaignDay[]>;
}

export interface MetaAdsDailyRequest extends BrandRef {
  readonly from: string;
  readonly to: string;
}

export interface MetaAdsReportService {
  metaAdsDaily(
    request: MetaAdsDailyRequest,
  ): Promise<Result<readonly MetaAdsCampaignDay[], AppError>>;
}

export function createMetaAdsReportService(deps: {
  readonly store: MetaAdsReportStore;
}): MetaAdsReportService {
  return {
    async metaAdsDaily(request) {
      const range = parseReportRange(request.from, request.to);
      if (!range.ok) return range;
      return ok(
        await deps.store.metaAdsDaily(
          { tenantId: request.tenantId, brandId: request.brandId },
          range.value,
          MAX_META_ADS_ROWS,
        ),
      );
    },
  };
}
