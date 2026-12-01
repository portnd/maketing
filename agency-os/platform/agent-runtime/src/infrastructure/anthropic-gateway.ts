import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { AppError, err, ok, type Result } from '@agency-os/kernel';
import type { GatewayResponse, ModelGateway, StopReason } from '../application/ports.js';
import type { IterationUsage } from '../domain/pricing.js';

/**
 * Server-side refusal fallback: on a policy decline the API re-runs the request
 * on the model's server-defined fallback inside the same call. With "default",
 * a model that has no fallback simply runs alone.
 */
export const REFUSAL_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

const STOP_REASONS: readonly StopReason[] = [
  'end_turn',
  'max_tokens',
  'refusal',
  'stop_sequence',
  'tool_use',
  'pause_turn',
];

function toStopReason(value: string | null): StopReason {
  return value !== null && (STOP_REASONS as readonly string[]).includes(value)
    ? (value as StopReason)
    : 'other';
}

interface UsageLike {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_read_input_tokens: number | null;
  readonly cache_creation_input_tokens: number | null;
  readonly cache_creation: {
    readonly ephemeral_5m_input_tokens: number;
    readonly ephemeral_1h_input_tokens: number;
  } | null;
}

function toIteration(model: string, usage: UsageLike): IterationUsage {
  const cacheWrites = usage.cache_creation_input_tokens ?? 0;
  const breakdown = usage.cache_creation;
  return {
    model,
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    // Without a TTL breakdown, assume the default 5-minute TTL.
    cacheWrite5mTokens: breakdown ? breakdown.ephemeral_5m_input_tokens : cacheWrites,
    cacheWrite1hTokens: breakdown ? breakdown.ephemeral_1h_input_tokens : 0,
  };
}

/** Per-model billing: each sampling iteration (including a fallback model's) is priced on its own. */
export function iterationsOf(message: Anthropic.Beta.BetaMessage): IterationUsage[] {
  const billable = (message.usage.iterations ?? []).flatMap((entry) =>
    entry.type === 'message' || entry.type === 'fallback_message'
      ? [toIteration(entry.model ?? message.model, entry)]
      : [],
  );
  return billable.length > 0 ? billable : [toIteration(message.model, message.usage)];
}

function toResponse(message: Anthropic.Beta.BetaMessage, parsed: unknown): GatewayResponse {
  const text = message.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('');
  return {
    stopReason: toStopReason(message.stop_reason),
    text,
    parsed: parsed ?? undefined,
    servedModel: message.model,
    iterations: iterationsOf(message),
  };
}

/** Classifies SDK errors (most specific first): retryable outage vs. our own bug vs. bad credentials. */
export function mapAnthropicError(error: unknown): AppError {
  if (
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError
  ) {
    return new AppError('CONFIG_INVALID', 'Model provider rejected our credentials', {
      cause: error,
    });
  }
  if (error instanceof Anthropic.BadRequestError || error instanceof Anthropic.NotFoundError) {
    // The provider also answers 400 when the account cannot pay; say so, because no code change
    // fixes that. Only the error type and known causes are kept: provider messages can quote
    // request content, which must not reach logs.
    const body = (error.error ?? {}) as { error?: { type?: unknown; message?: unknown } };
    const type = typeof body.error?.type === 'string' ? body.error.type.slice(0, 64) : 'unknown';
    const message = typeof body.error?.message === 'string' ? body.error.message : '';
    const billing = /credit balance|billing|purchase credits/i.test(message);
    return new AppError(
      'INTERNAL',
      billing
        ? 'Model provider refused the request: the account has no credit left'
        : 'Model provider rejected the request shape',
      { cause: error, details: { providerErrorType: type, ...(billing && { billing: true }) } },
    );
  }
  if (
    error instanceof Anthropic.RateLimitError ||
    error instanceof Anthropic.InternalServerError ||
    error instanceof Anthropic.APIConnectionError ||
    error instanceof Anthropic.APIError
  ) {
    return new AppError('DEPENDENCY_UNAVAILABLE', 'Model provider unavailable', {
      cause: error,
      details: { dependency: 'anthropic' },
    });
  }
  return new AppError('INTERNAL', 'Unexpected model gateway failure', { cause: error });
}

/**
 * The JSON the model returned for a structured-output request, or undefined when it is not
 * JSON at all. Validation against the schema is the runtime's job, deliberately: the SDK's
 * `messages.parse` throws on a mismatch, which would lose the usage of a call that was
 * already billed and turn a retryable bad answer into an internal error.
 */
export function parseJsonText(message: Anthropic.Beta.BetaMessage): unknown {
  const text = message.content.find((block) => block.type === 'text')?.text;
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Anthropic adapter. Uses the beta Messages endpoint for server-side refusal
 * fallback; structured output sends a JSON schema built from the Zod schema.
 * Thinking is left to the model's adaptive default (it cannot be disabled on
 * Opus 5.5); depth is controlled with `output_config.effort`.
 */
export function createAnthropicGateway(client: Anthropic): ModelGateway {
  return {
    async generate(request): Promise<Result<GatewayResponse, AppError>> {
      const base = {
        model: request.model,
        max_tokens: request.maxTokens,
        system: request.system,
        messages: [{ role: 'user' as const, content: request.user }],
        betas: [REFUSAL_FALLBACK_BETA],
        fallbacks: 'default' as const,
      };
      try {
        const message = await client.beta.messages.create({
          ...base,
          output_config: request.outputSchema
            ? { effort: request.effort, format: betaZodOutputFormat(request.outputSchema) }
            : { effort: request.effort },
        });
        return ok(toResponse(message, request.outputSchema ? parseJsonText(message) : undefined));
      } catch (error) {
        return err(mapAnthropicError(error));
      }
    },
  };
}

export interface AnthropicGatewayOptions {
  /** Read from Secrets Manager (or the environment in evals); never logged. */
  readonly apiKey: string;
  readonly baseURL?: string;
  /** SDK-level retries for transient errors; Temporal adds its own on top for activities. */
  readonly maxRetries?: number;
  readonly timeoutMs?: number;
}

/**
 * Builds the gateway from configuration, so callers outside this package never import the SDK
 * (ESLint boundary, ADR 0015).
 */
export function createAnthropicGatewayFromOptions(options: AnthropicGatewayOptions): ModelGateway {
  return createAnthropicGateway(
    new Anthropic({
      apiKey: options.apiKey,
      maxRetries: options.maxRetries ?? 2,
      timeout: options.timeoutMs ?? 120_000,
      ...(options.baseURL !== undefined && { baseURL: options.baseURL }),
    }),
  );
}
