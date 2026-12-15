import type { TenantId } from '@agency-os/kernel';

/**
 * What the Content Engine tells the progress reports (ADR 0052): counts only, never the words.
 * Ranges are inclusive Bangkok calendar days (`YYYY-MM-DD`).
 */
export interface ContentReportingFacts {
  activity(
    ref: { readonly tenantId: TenantId; readonly brandId: string },
    range: { readonly from: string; readonly to: string },
  ): Promise<ContentActivity>;
}

export interface ContentActivity {
  /** The Bangkok day of the brand's first item, created or published; null before any. */
  readonly trackedFrom: string | null;
  /** Items published in the range (archived ones keep their publication). */
  readonly published: number;
}
