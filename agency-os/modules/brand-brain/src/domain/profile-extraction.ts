import type { Id, TenantId } from '@agency-os/kernel';
import type { BrandId } from './document.js';

/**
 * An AI profile extraction job: requested by a person, run by the worker, ending in a draft
 * profile version that a human then approves (ADR 0025).
 */
export type ProfileExtractionId = Id<'ProfileExtractionId'>;

export const EXTRACTION_STATUSES = ['pending', 'succeeded', 'failed'] as const;
export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];

export const MAX_EXTRACTION_FAILURE_REASON_LENGTH = 500;

export interface ProfileExtraction {
  readonly id: ProfileExtractionId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly status: ExtractionStatus;
  readonly requestedBy: { readonly type: 'user' | 'agent' | 'system'; readonly id: string };
  /** The draft version the job produced; present exactly when it succeeded. */
  readonly profileVersion?: number;
  /** Why the job failed (an error code, never model output); present exactly when it failed. */
  readonly failureReason?: string;
  readonly completedAt?: Date;
  readonly createdAt: Date;
}
