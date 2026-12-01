import type { ExtractionStatus, ProfileExtractionRunner } from '@agency-os/brand-brain';
import { parseId, type AppError, type Result } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';

export interface ProfileExtractionInput {
  readonly tenantId: string;
  readonly extractionId: string;
}

/** Errors a later attempt can fix on its own: provider outages, throttling, bad output. */
const RETRYABLE: readonly AppError['code'][] = [
  'DEPENDENCY_UNAVAILABLE',
  'RATE_LIMITED',
  'MODEL_OUTPUT_INVALID',
];

/**
 * The failure type is the error code, so the workflow records why the job failed. Everything
 * else (no budget, no key, a refusal, bugs) is permanent: the job is failed straight away.
 */
function settle(result: Result<ExtractionStatus, AppError>): ExtractionStatus {
  if (result.ok) return result.value;
  throw RETRYABLE.includes(result.error.code)
    ? ApplicationFailure.retryable(result.error.message, result.error.code)
    : ApplicationFailure.nonRetryable(result.error.message, result.error.code);
}

function parseRef(input: ProfileExtractionInput) {
  const tenantId = parseId('TenantId', input.tenantId);
  const extractionId = parseId('ProfileExtractionId', input.extractionId);
  if (!tenantId.ok || !extractionId.ok) {
    throw ApplicationFailure.nonRetryable('Invalid profile extraction input', 'VALIDATION_FAILED');
  }
  return { tenantId: tenantId.value, extractionId: extractionId.value };
}

export interface ProfileExtractionActivities {
  runProfileExtraction(input: ProfileExtractionInput): Promise<ExtractionStatus>;
  failProfileExtraction(
    input: ProfileExtractionInput & { readonly reason: string },
  ): Promise<ExtractionStatus>;
}

export function createProfileExtractionActivities(deps: {
  readonly runner: ProfileExtractionRunner;
}): ProfileExtractionActivities {
  return {
    async runProfileExtraction(input) {
      return settle(await deps.runner.run(parseRef(input)));
    },
    async failProfileExtraction(input) {
      return settle(await deps.runner.fail({ ...parseRef(input), reason: input.reason }));
    },
  };
}
