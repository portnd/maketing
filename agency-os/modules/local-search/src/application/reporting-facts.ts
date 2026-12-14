import type { TenantId } from '@agency-os/kernel';

/**
 * What Local Search tells the progress reports (ADR 0052): aggregates only, never review text.
 * Dates are Bangkok calendar days (`YYYY-MM-DD`), ranges inclusive.
 */
export interface LocalSearchReportingFacts {
  /**
   * The oldest review date, the day of the last import (Bangkok) and the number of reviews whose
   * review date falls in the range.
   */
  reviewActivity(
    ref: ReportingBrandRef,
    range: DayRange,
  ): Promise<{
    readonly firstReviewedOn: string | null;
    readonly lastImportedOn: string | null;
    readonly reviewsInRange: number;
  }>;
  /** The newest rating snapshot of each listing captured within the window. */
  latestSnapshots(
    ref: ReportingBrandRef,
    window: DayRange,
  ): Promise<
    readonly {
      readonly locationId: string;
      readonly capturedOn: string;
      readonly ratingX100: number;
      readonly reviewCount: number;
    }[]
  >;
}

export interface ReportingBrandRef {
  readonly tenantId: TenantId;
  readonly brandId: string;
}

export interface DayRange {
  readonly from: string;
  readonly to: string;
}
