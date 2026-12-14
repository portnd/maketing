import type { TenantId } from '@agency-os/kernel';

/**
 * What the Booking Engine tells the progress reports (ADR 0052): counts only, never customers.
 * Ranges are inclusive Bangkok calendar days (`YYYY-MM-DD`).
 */
export interface BookingReportingFacts {
  activity(
    ref: { readonly tenantId: TenantId; readonly brandId: string },
    range: { readonly from: string; readonly to: string },
  ): Promise<BookingActivity>;
}

export interface BookingActivity {
  /** The Bangkok day the brand's first service or booking was created; null before any. */
  readonly trackedFrom: string | null;
  /** Bookings requested (created) in the range, whatever became of them. */
  readonly requested: number;
  /** Bookings completed whose session started in the range. */
  readonly completed: number;
}
