import {
  AppError,
  err,
  ok,
  type Clock,
  type IdGenerator,
  type Result,
  type TenantId,
} from '@agency-os/kernel';
import { SpanStatusCode, trace, type Span, type Tracer } from '@opentelemetry/api';
import {
  DEFAULT_EMBEDDING_MODEL,
  defaultBatchLimits,
  EMBEDDING_MODELS,
  embeddingCostMicros,
  planBatches,
  type EmbeddingInputType,
  type EmbeddingModelId,
} from '../domain/embeddings.js';
import type { EmbeddingGateway, SpendGuard, SpendRecord } from './ports.js';
import { validatePurpose } from './purpose.js';

/** Brand Brain chunks are at most 4 000 characters; queries are far shorter. */
export const MAX_EMBED_TEXT_CHARS = 4_000;
/** One call embeds at most one document's chunks; larger jobs are split by the caller. */
export const MAX_EMBED_TEXTS_PER_CALL = 2_000;

export interface EmbedCall {
  readonly tenantId: TenantId;
  /** What the embedding is for, in dotted lower snake case — e.g. `brand_brain.document_embed`. */
  readonly purpose: string;
  readonly inputType: EmbeddingInputType;
  readonly texts: readonly string[];
}

export interface EmbedResult {
  readonly model: EmbeddingModelId;
  readonly dimensions: number;
  /** One unit-length vector per input text, in input order. */
  readonly vectors: readonly (readonly number[])[];
  readonly totalTokens: number;
  readonly costMicros: bigint;
}

export interface Embedder {
  embed(call: EmbedCall): Promise<Result<EmbedResult, AppError>>;
}

export interface EmbedderDependencies {
  readonly gateway: EmbeddingGateway;
  readonly spend: SpendGuard;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly model?: EmbeddingModelId;
  readonly tracer?: Tracer;
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid embed call: ${message}`, {
    details: { field },
  });
}

/** A unit-normalised vector of the expected size with only finite components. */
function isUsableVector(vector: readonly number[], dimensions: number): boolean {
  if (vector.length !== dimensions) return false;
  let squaredNorm = 0;
  for (const component of vector) {
    if (!Number.isFinite(component)) return false;
    squaredNorm += component * component;
  }
  return Math.abs(Math.sqrt(squaredNorm) - 1) < 1e-3;
}

/**
 * The single path to embedding models. Like generation, every call is budget-checked first,
 * each provider request is written to the tenant's cost ledger, and spans carry no content.
 * Requests are batched within provider limits; if a batch fails, the spend of the batches
 * that already ran is still recorded and the call fails as a whole.
 */
export function createEmbedder(deps: EmbedderDependencies): Embedder {
  const model = deps.model ?? DEFAULT_EMBEDDING_MODEL;
  const spec = EMBEDDING_MODELS[model];
  const limits = defaultBatchLimits(model);
  const tracer = deps.tracer ?? trace.getTracer('@agency-os/agent-runtime');

  function validate(call: EmbedCall): AppError | undefined {
    const purpose = validatePurpose(call.purpose, 'embed call');
    if (!purpose.ok) return purpose.error;
    if (call.texts.length === 0 || call.texts.length > MAX_EMBED_TEXTS_PER_CALL) {
      return invalid('texts', `texts must contain 1–${String(MAX_EMBED_TEXTS_PER_CALL)} items`);
    }
    const bad = call.texts.findIndex(
      (text) => text.trim().length === 0 || text.length > MAX_EMBED_TEXT_CHARS,
    );
    if (bad !== -1) {
      return invalid(
        'texts',
        `text ${String(bad)} must be non-blank and at most ${String(MAX_EMBED_TEXT_CHARS)} characters`,
      );
    }
    return undefined;
  }

  return {
    async embed(call) {
      const problem = validate(call);
      if (problem) return err(problem);

      const allowed = await deps.spend.assertAllowed(call.tenantId);
      if (!allowed.ok) return allowed;

      const callId = deps.ids.next<'EmbeddingCallId'>();
      return tracer.startActiveSpan('agent.embed', async (span: Span) => {
        span.setAttributes({
          'gen_ai.system': spec.provider,
          'gen_ai.operation.name': 'embeddings',
          'gen_ai.request.model': model,
          'agency.agent.call_id': callId,
          'agency.agent.purpose': call.purpose,
          'agency.embedding.input_type': call.inputType,
          'agency.embedding.texts': call.texts.length,
          'agency.tenant_id': call.tenantId,
        });
        const vectors: (readonly number[])[] = [];
        let totalTokens = 0;
        let costMicros = 0n;
        try {
          for (const batch of planBatches(call.texts, limits)) {
            const response = await deps.gateway.embed({
              model,
              inputType: call.inputType,
              texts: batch.map((index) => call.texts[index] ?? ''),
            });
            if (!response.ok) {
              span.setStatus({ code: SpanStatusCode.ERROR, message: response.error.code });
              return response;
            }
            const batchCost = embeddingCostMicros(model, response.value.totalTokens);
            const record: SpendRecord = {
              provider: spec.provider,
              referenceType: 'embedding_call',
              model,
              tokens: response.value.totalTokens,
              costMicros: batchCost,
              estimated: false,
              occurredAt: deps.clock.now(),
              callId,
            };
            await deps.spend.record(call.tenantId, [record]);
            totalTokens += response.value.totalTokens;
            costMicros += batchCost;

            const usable =
              response.value.vectors.length === batch.length &&
              response.value.vectors.every((vector) => isUsableVector(vector, spec.dimensions));
            if (!usable) {
              span.setStatus({ code: SpanStatusCode.ERROR, message: 'MODEL_OUTPUT_INVALID' });
              return err(
                new AppError('MODEL_OUTPUT_INVALID', 'The embedding response was unusable', {
                  details: { callId, reason: 'malformed_vectors' },
                }),
              );
            }
            vectors.push(...response.value.vectors);
          }
          span.setAttributes({
            'gen_ai.usage.input_tokens': totalTokens,
            'agency.agent.cost_micros': Number(costMicros),
          });
          return ok({ model, dimensions: spec.dimensions, vectors, totalTokens, costMicros });
        } catch (error) {
          span.setStatus({ code: SpanStatusCode.ERROR, message: 'exception' });
          throw error;
        } finally {
          span.end();
        }
      });
    },
  };
}
