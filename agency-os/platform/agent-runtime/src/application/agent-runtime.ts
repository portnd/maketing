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
import type { z } from 'zod';
import { DEFAULT_ROUTES, type Effort, type ModelRoutes, type ModelTier } from '../domain/models.js';
import {
  isPricedModel,
  iterationCostMicros,
  promptTokens,
  type IterationUsage,
} from '../domain/pricing.js';
import { findRepetitionInOutput } from '../domain/output-quality.js';
import {
  buildPrompt,
  DEFAULT_PROMPT_LIMITS,
  type PromptInput,
  type PromptLimits,
} from '../domain/prompt.js';
import type { GatewayResponse, ModelGateway, SpendGuard, SpendRecord } from './ports.js';
import { validatePurpose } from './purpose.js';

export interface AgentCall {
  readonly tenantId: TenantId;
  /** What the call is for, in dotted lower snake case — e.g. `brand_brain.profile_extract`. */
  readonly purpose: string;
  readonly tier: ModelTier;
  readonly prompt: PromptInput;
  readonly effort?: Effort;
  /** Defaults to 16 000, the ceiling for non-streaming requests. */
  readonly maxTokens?: number;
}

export interface AgentResultMeta {
  readonly callId: string;
  readonly model: string;
  readonly costMicros: bigint;
  readonly usage: readonly IterationUsage[];
}

export interface AgentTextResult extends AgentResultMeta {
  readonly text: string;
}

export interface AgentObjectResult<T> extends AgentResultMeta {
  readonly value: T;
}

export interface AgentRuntime {
  generateText(call: AgentCall): Promise<Result<AgentTextResult, AppError>>;
  generateObject<S extends z.ZodType>(
    call: AgentCall,
    schema: S,
  ): Promise<Result<AgentObjectResult<z.output<S>>, AppError>>;
}

export interface AgentRuntimeDependencies {
  readonly gateway: ModelGateway;
  readonly spend: SpendGuard;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly routes?: ModelRoutes;
  readonly limits?: PromptLimits;
  readonly tracer?: Tracer;
}

export const MAX_NON_STREAMING_TOKENS = 16_000;
export { MAX_PURPOSE_LENGTH } from './purpose.js';

/** Effort per tier when the caller does not choose: deep for reasoning, lean for bulk. */
export const DEFAULT_EFFORT: Readonly<Record<ModelTier, Effort>> = {
  reasoning: 'high',
  standard: 'medium',
  bulk: 'low',
};

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid agent call: ${message}`, {
    details: { field },
  });
}

/**
 * The single path from Agency OS to a model. Every call is budget-checked
 * before it runs, priced from the provider's own usage report, written to the
 * tenant's cost ledger (even when the answer is unusable — tokens were billed),
 * and traced without its content.
 */
export function createAgentRuntime(deps: AgentRuntimeDependencies): AgentRuntime {
  const routes = deps.routes ?? DEFAULT_ROUTES;
  const limits = deps.limits ?? DEFAULT_PROMPT_LIMITS;
  const tracer = deps.tracer ?? trace.getTracer('@agency-os/agent-runtime');

  async function run(
    call: AgentCall,
    outputSchema: z.ZodType | undefined,
  ): Promise<Result<{ response: GatewayResponse; meta: AgentResultMeta }, AppError>> {
    const purpose = validatePurpose(call.purpose, 'agent call');
    if (!purpose.ok) return purpose;
    const maxTokens = call.maxTokens ?? MAX_NON_STREAMING_TOKENS;
    if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > MAX_NON_STREAMING_TOKENS) {
      return err(invalid('maxTokens', `maxTokens must be 1–${String(MAX_NON_STREAMING_TOKENS)}`));
    }
    const prompt = buildPrompt(call.prompt, limits);
    if (!prompt.ok) return prompt;

    const allowed = await deps.spend.assertAllowed(call.tenantId);
    if (!allowed.ok) return allowed;

    const model = routes[call.tier];
    const effort = call.effort ?? DEFAULT_EFFORT[call.tier];
    const callId = deps.ids.next<'AgentCallId'>();

    return tracer.startActiveSpan('agent.generate', async (span: Span) => {
      span.setAttributes({
        'gen_ai.system': 'anthropic',
        'gen_ai.request.model': model,
        'gen_ai.request.max_tokens': maxTokens,
        'agency.agent.call_id': callId,
        'agency.agent.purpose': call.purpose,
        'agency.agent.tier': call.tier,
        'agency.agent.effort': effort,
        'agency.tenant_id': call.tenantId,
        'agency.agent.structured': outputSchema !== undefined,
      });
      try {
        const generated = await deps.gateway.generate({
          model,
          system: prompt.value.system,
          user: prompt.value.user,
          maxTokens,
          effort,
          ...(outputSchema && { outputSchema }),
        });
        if (!generated.ok) {
          span.setStatus({ code: SpanStatusCode.ERROR, message: generated.error.code });
          return generated;
        }
        const response = generated.value;
        const occurredAt = deps.clock.now();
        const records: SpendRecord[] = response.iterations.map((usage) => ({
          provider: 'anthropic',
          referenceType: 'agent_call',
          model: usage.model,
          tokens: promptTokens(usage) + usage.outputTokens,
          costMicros: iterationCostMicros(usage),
          estimated: !isPricedModel(usage.model),
          occurredAt,
          callId,
        }));
        await deps.spend.record(call.tenantId, records);

        const costMicros = records.reduce((sum, record) => sum + record.costMicros, 0n);
        span.setAttributes({
          'gen_ai.response.model': response.servedModel,
          'gen_ai.response.finish_reasons': [response.stopReason],
          'gen_ai.usage.input_tokens': response.iterations.reduce((n, u) => n + promptTokens(u), 0),
          'gen_ai.usage.output_tokens': response.iterations.reduce((n, u) => n + u.outputTokens, 0),
          'agency.agent.cost_micros': Number(costMicros),
          'agency.agent.cost_estimated': records.some((record) => record.estimated),
          'agency.agent.fallback': response.servedModel !== model,
        });

        if (response.stopReason === 'refusal') {
          span.setStatus({ code: SpanStatusCode.ERROR, message: 'MODEL_REFUSED' });
          return err(
            new AppError('MODEL_REFUSED', 'The model declined the request', {
              details: { callId },
            }),
          );
        }
        if (response.stopReason === 'max_tokens') {
          span.setStatus({ code: SpanStatusCode.ERROR, message: 'MODEL_OUTPUT_INVALID' });
          return err(
            new AppError('MODEL_OUTPUT_INVALID', 'The model output was truncated at max_tokens', {
              details: { callId, reason: 'truncated' },
            }),
          );
        }
        return ok({
          response,
          meta: { callId, model: response.servedModel, costMicros, usage: response.iterations },
        });
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: 'exception' });
        throw error;
      } finally {
        span.end();
      }
    });
  }

  /** Well-formed output can still be degenerate (a phrase looping); nobody should see it. */
  function rejectRepetition(callId: string, output: unknown): AppError | undefined {
    const found = findRepetitionInOutput(output);
    if (found === undefined) return undefined;
    return new AppError('MODEL_OUTPUT_INVALID', 'The model output repeats itself', {
      details: {
        callId,
        reason: 'degenerate_repetition',
        path: found.path,
        unitLength: found.unitLength,
        repeats: found.repeats,
      },
    });
  }

  return {
    async generateText(call) {
      const result = await run(call, undefined);
      if (!result.ok) return result;
      const { text } = result.value.response;
      const repetition = rejectRepetition(result.value.meta.callId, text);
      return repetition === undefined ? ok({ ...result.value.meta, text }) : err(repetition);
    },

    async generateObject(call, schema) {
      const result = await run(call, schema);
      if (!result.ok) return result;
      // Defence in depth: validate even when the provider already constrained the output.
      const validated = schema.safeParse(result.value.response.parsed);
      if (!validated.success) {
        return err(
          new AppError(
            'MODEL_OUTPUT_INVALID',
            'The model output did not match the required schema',
            {
              details: { callId: result.value.meta.callId, reason: 'schema_mismatch' },
            },
          ),
        );
      }
      const repetition = rejectRepetition(result.value.meta.callId, validated.data);
      if (repetition !== undefined) return err(repetition);
      return ok({ ...result.value.meta, value: validated.data });
    },
  };
}
