import { AppError, err, ok, type Result } from '@agency-os/kernel';
import type { BrandRef } from './connections-service.js';
import { addDays, type LocalDate } from '../domain/local-date.js';
import {
  PAGE_TWO,
  pageTwoOpportunities,
  TARGET_POSITION,
  type PageTwoOpportunity,
  type QueryPagePerformance,
} from '../domain/seo-opportunities.js';
import type { DateWindow } from '../domain/sync-plan.js';

/**
 * Read-only queries for SEO reports, in the tenant's scope (RLS).
 * - `searchConsoleSyncedThrough`: the latest day every active or paused Search Console
 *   connection of the brand has synced, or null when there is none or none has synced yet
 * - `searchConsolePerformance`: terms and pages summed over the window, position weighted by
 *   impressions, only those inside the position band and with at least `minImpressions`
 */
export interface SeoReportStore {
  searchConsoleSyncedThrough(ref: BrandRef): Promise<LocalDate | null>;
  searchConsolePerformance(
    ref: BrandRef,
    query: {
      readonly window: DateWindow;
      readonly positionFrom: number;
      readonly positionTo: number;
      readonly minImpressions: number;
    },
  ): Promise<readonly QueryPagePerformance[]>;
}

export interface PageTwoRequest extends BrandRef {
  /** Days back from the latest synced day, inclusive (7–90). */
  readonly days: number;
  readonly minImpressions: number;
  readonly limit: number;
}

export interface PageTwoReport {
  /** The days the report covers; null when the brand has no synced Search Console data. */
  readonly window: DateWindow | null;
  readonly targetPosition: number;
  readonly items: readonly PageTwoOpportunity[];
}

export interface SeoReportsService {
  pageTwoKeywords(request: PageTwoRequest): Promise<Result<PageTwoReport, AppError>>;
}

export const PAGE_TWO_LIMITS = {
  days: { min: 7, max: 90, default: 28 },
  minImpressions: { min: 1, max: 100_000, default: 10 },
  limit: { min: 1, max: 500, default: 100 },
} as const;

function within(value: number, bounds: { readonly min: number; readonly max: number }): boolean {
  return Number.isInteger(value) && value >= bounds.min && value <= bounds.max;
}

/** SEO reports from the Search Console warehouse tables (ADR 0028, Sprint 7 item 5). */
export function createSeoReportsService(deps: {
  readonly store: SeoReportStore;
}): SeoReportsService {
  return {
    async pageTwoKeywords(request) {
      const invalid = (['days', 'minImpressions', 'limit'] as const).filter(
        (field) => !within(request[field], PAGE_TWO_LIMITS[field]),
      );
      if (invalid.length > 0) {
        return err(
          new AppError('VALIDATION_FAILED', 'The report parameters are out of range', {
            details: { fields: invalid },
          }),
        );
      }
      const ref = { tenantId: request.tenantId, brandId: request.brandId };
      const end = await deps.store.searchConsoleSyncedThrough(ref);
      if (end === null) return ok({ window: null, targetPosition: TARGET_POSITION, items: [] });

      const window = { start: addDays(end, 1 - request.days), end };
      const rows = await deps.store.searchConsolePerformance(ref, {
        window,
        positionFrom: PAGE_TWO.from,
        positionTo: PAGE_TWO.to,
        minImpressions: request.minImpressions,
      });
      return ok({
        window,
        targetPosition: TARGET_POSITION,
        items: pageTwoOpportunities(rows, {
          minImpressions: request.minImpressions,
          limit: request.limit,
        }),
      });
    },
  };
}
