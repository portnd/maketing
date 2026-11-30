import type { BrandBrainService, DocumentStatus } from '@agency-os/brand-brain';
import { parseId, type AppError } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';

export interface BrandDocumentInput {
  readonly tenantId: string;
  readonly documentId: string;
}

/** Errors a later attempt can fix on its own: provider outages, throttling, bad responses. */
const RETRYABLE: readonly AppError['code'][] = [
  'DEPENDENCY_UNAVAILABLE',
  'RATE_LIMITED',
  'MODEL_OUTPUT_INVALID',
];

/**
 * The failure type is the error code, so the workflow can record why a document failed.
 * Everything else (no budget, bad configuration, missing document, bugs) is non-retryable:
 * retrying would only spend time, so the document is marked failed straight away.
 */
function toFailure(error: AppError): ApplicationFailure {
  return RETRYABLE.includes(error.code)
    ? ApplicationFailure.retryable(error.message, error.code)
    : ApplicationFailure.nonRetryable(error.message, error.code);
}

export interface BrandBrainActivities {
  embedBrandDocument(input: BrandDocumentInput): Promise<DocumentStatus>;
  failBrandDocument(
    input: BrandDocumentInput & { readonly reason: string },
  ): Promise<DocumentStatus>;
}

function parseRef(input: BrandDocumentInput) {
  const tenantId = parseId('TenantId', input.tenantId);
  const documentId = parseId('BrandDocumentId', input.documentId);
  if (!tenantId.ok || !documentId.ok) {
    throw ApplicationFailure.nonRetryable('Invalid brand document input', 'VALIDATION_FAILED');
  }
  return { tenantId: tenantId.value, documentId: documentId.value };
}

export function createBrandBrainActivities(deps: {
  readonly brandBrain: BrandBrainService;
}): BrandBrainActivities {
  return {
    async embedBrandDocument(input) {
      const result = await deps.brandBrain.embedDocument(parseRef(input));
      if (!result.ok) throw toFailure(result.error);
      return result.value;
    },

    async failBrandDocument(input) {
      const result = await deps.brandBrain.failDocument({
        ...parseRef(input),
        reason: input.reason,
      });
      if (!result.ok) throw toFailure(result.error);
      return result.value;
    },
  };
}
