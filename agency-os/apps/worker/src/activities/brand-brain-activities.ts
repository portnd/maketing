import type { BrandBrainService, DocumentStatus } from '@agency-os/brand-brain';
import { parseId, type AppError, type Result } from '@agency-os/kernel';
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
 * Everything else (no budget, bad configuration, bugs) is non-retryable:
 * retrying would only spend time, so the document is marked failed straight away.
 */
function toFailure(error: AppError): ApplicationFailure {
  return RETRYABLE.includes(error.code)
    ? ApplicationFailure.retryable(error.message, error.code)
    : ApplicationFailure.nonRetryable(error.message, error.code);
}

/**
 * `erased`: the document no longer exists. Documents only disappear through PDPA erasure
 * (they are inserted together with the event that starts this work), so there is nothing
 * left to embed or to mark failed, and the workflow simply ends.
 */
export type EmbeddingStatus = DocumentStatus | 'erased';

export interface BrandBrainActivities {
  embedBrandDocument(input: BrandDocumentInput): Promise<EmbeddingStatus>;
  failBrandDocument(
    input: BrandDocumentInput & { readonly reason: string },
  ): Promise<EmbeddingStatus>;
}

function settle(result: Result<DocumentStatus, AppError>): EmbeddingStatus {
  if (result.ok) return result.value;
  if (result.error.code === 'NOT_FOUND') return 'erased';
  throw toFailure(result.error);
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
      return settle(await deps.brandBrain.embedDocument(parseRef(input)));
    },

    async failBrandDocument(input) {
      return settle(
        await deps.brandBrain.failDocument({ ...parseRef(input), reason: input.reason }),
      );
    },
  };
}
