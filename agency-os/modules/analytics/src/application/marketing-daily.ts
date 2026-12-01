import { AppError, err, ok, type Result } from '@agency-os/kernel';
import type { BrandRef } from './connections-service.js';
import { daysBetween, parseLocalDate, type LocalDate } from '../domain/local-date.js';

/** One brand and day: Google Search and GA4 totals side by side (analytics_read.marketing_daily). */
export interface MarketingDay {
  readonly date: LocalDate;
  readonly searchClicks: number;
  readonly searchImpressions: number;
  readonly sessions: number;
  readonly engagedSessions: number;
  readonly keyEvents: number;
  /** Revenue in the minor unit of `currency` (satang, cents); 0 when GA4 has no row that day. */
  readonly revenueMinor: number;
  /** Null on days with Search Console data only. */
  readonly currency: string | null;
}

export interface MarketingDailyStore {
  /** Days with any data in the range, oldest first, in the tenant's scope (RLS). */
  marketingDaily(
    ref: BrandRef,
    range: { readonly from: LocalDate; readonly to: LocalDate },
  ): Promise<readonly MarketingDay[]>;
}

export interface MarketingDailyRequest extends BrandRef {
  readonly from: string;
  readonly to: string;
}

/** A year and a day: enough for year-on-year, small enough for one response. */
export const MAX_MARKETING_DAYS = 366;

export interface MarketingDailyService {
  marketingDaily(
    request: MarketingDailyRequest,
  ): Promise<Result<readonly MarketingDay[], AppError>>;
}

export function createMarketingDailyService(deps: {
  readonly store: MarketingDailyStore;
}): MarketingDailyService {
  return {
    async marketingDaily(request) {
      const from = parseLocalDate(request.from);
      const to = parseLocalDate(request.to);
      if (from === undefined || to === undefined) {
        return err(
          new AppError('VALIDATION_FAILED', 'Dates must be real YYYY-MM-DD calendar dates', {
            details: {
              fields: [
                ...(from === undefined ? ['from'] : []),
                ...(to === undefined ? ['to'] : []),
              ],
            },
          }),
        );
      }
      const days = daysBetween(from, to) + 1;
      if (days < 1 || days > MAX_MARKETING_DAYS) {
        return err(
          new AppError(
            'VALIDATION_FAILED',
            `The range must run forwards and cover at most ${String(MAX_MARKETING_DAYS)} days`,
            { details: { fields: ['from', 'to'] } },
          ),
        );
      }
      return ok(
        await deps.store.marketingDaily(
          { tenantId: request.tenantId, brandId: request.brandId },
          { from, to },
        ),
      );
    },
  };
}
