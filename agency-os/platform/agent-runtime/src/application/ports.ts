import type { AppError, Result, TenantId } from '@agency-os/kernel';
import type { z } from 'zod';
import type { EmbeddingInputType, EmbeddingModelId } from '../domain/embeddings.js';
import type { Effort, ModelId } from '../domain/models.js';
import type { IterationUsage } from '../domain/pricing.js';

export interface GatewayRequest {
  readonly model: ModelId;
  readonly system: string;
  readonly user: string;
  readonly maxTokens: number;
  readonly effort: Effort;
  /** When present, the provider constrains output to this schema. */
  readonly outputSchema?: z.ZodType;
}

export type StopReason =
  'end_turn' | 'max_tokens' | 'refusal' | 'stop_sequence' | 'tool_use' | 'pause_turn' | 'other';

export interface GatewayResponse {
  readonly stopReason: StopReason;
  /** Concatenated text blocks (may be empty). */
  readonly text: string;
  /** Provider-parsed structured output; `undefined` without a schema or on failure. */
  readonly parsed: unknown;
  /** The model that produced the final answer (differs from the request after a fallback). */
  readonly servedModel: string;
  /** One entry per model sampling iteration, each billed at its own model's rates. */
  readonly iterations: readonly IterationUsage[];
}

/** Port to a model provider. Transport failures are returned, not thrown. */
export interface ModelGateway {
  generate(request: GatewayRequest): Promise<Result<GatewayResponse, AppError>>;
}

export interface EmbeddingGatewayRequest {
  readonly model: EmbeddingModelId;
  readonly inputType: EmbeddingInputType;
  /** Never truncated by the provider: an over-long text is an error, not a partial vector. */
  readonly texts: readonly string[];
}

export interface EmbeddingGatewayResponse {
  /** One vector per input text, in input order. */
  readonly vectors: readonly (readonly number[])[];
  readonly totalTokens: number;
}

/** Port to an embedding provider. Transport failures are returned, not thrown. */
export interface EmbeddingGateway {
  embed(request: EmbeddingGatewayRequest): Promise<Result<EmbeddingGatewayResponse, AppError>>;
}

export interface SpendRecord {
  readonly provider: 'anthropic' | 'voyage' | 'local';
  /** What the spend is attributed to in the cost ledger. */
  readonly referenceType: 'agent_call' | 'embedding_call';
  readonly model: string;
  readonly tokens: number;
  readonly costMicros: bigint;
  /** True when the model was not in the price table and was priced conservatively. */
  readonly estimated: boolean;
  readonly occurredAt: Date;
  readonly callId: string;
}

/** Port to the tenant's budget and cost ledger. */
export interface SpendGuard {
  /** Fails closed: no budget, an exceeded budget or uncountable spend all block. */
  assertAllowed(tenantId: TenantId): Promise<Result<void, AppError>>;
  record(tenantId: TenantId, records: readonly SpendRecord[]): Promise<void>;
}
