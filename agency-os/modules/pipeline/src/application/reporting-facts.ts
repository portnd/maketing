import type { TenantId } from '@agency-os/kernel';

/**
 * What the B2B pipeline tells the progress reports (ADR 0052): counts and sums only, never names
 * or contacts. Ranges are inclusive Bangkok calendar days (`YYYY-MM-DD`).
 */
export interface PipelineReportingFacts {
  activity(
    ref: { readonly tenantId: TenantId; readonly brandId: string },
    range: { readonly from: string; readonly to: string },
  ): Promise<PipelineActivity>;
}

export interface PipelineActivity {
  /** The Bangkok day of the brand's first account or deal; null before any. */
  readonly trackedFrom: string | null;
  /** Deals created in the range. */
  readonly dealsCreated: number;
  /** Deals won in the range (a won deal never changes, so its stage change is the win), per currency. */
  readonly won: readonly {
    readonly currency: string;
    readonly deals: number;
    readonly valueMinor: number;
  }[];
}
