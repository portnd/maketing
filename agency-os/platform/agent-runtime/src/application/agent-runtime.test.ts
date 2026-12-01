import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import { ManualClock, SequentialIdGenerator } from '@agency-os/testing';
import {
  TracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { IterationUsage } from '../domain/pricing.js';
import {
  createAgentRuntime,
  DEFAULT_EFFORT,
  MAX_PURPOSE_LENGTH,
  type AgentCall,
} from './agent-runtime.js';
import type {
  GatewayRequest,
  GatewayResponse,
  ModelGateway,
  SpendGuard,
  SpendRecord,
} from './ports.js';

const TENANT = '00000000-0000-7000-8000-000000000001' as TenantId;

const iteration = (overrides: Partial<IterationUsage> = {}): IterationUsage => ({
  model: 'claude-sonnet-5-5',
  inputTokens: 1_000,
  outputTokens: 500,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  ...overrides,
});

const response = (overrides: Partial<GatewayResponse> = {}): GatewayResponse => ({
  stopReason: 'end_turn',
  text: 'Three caption options…',
  parsed: undefined,
  servedModel: 'claude-sonnet-5-5',
  iterations: [iteration()],
  ...overrides,
});

class FakeGateway implements ModelGateway {
  requests: GatewayRequest[] = [];
  next: Result<GatewayResponse, AppError> | Error = ok(response());
  generate(request: GatewayRequest) {
    this.requests.push(request);
    return this.next instanceof Error ? Promise.reject(this.next) : Promise.resolve(this.next);
  }
}

class FakeSpend implements SpendGuard {
  allowed: Result<void, AppError> = ok(undefined);
  recorded: { tenantId: TenantId; records: readonly SpendRecord[] }[] = [];
  checks = 0;
  assertAllowed() {
    this.checks += 1;
    return Promise.resolve(this.allowed);
  }
  record(tenantId: TenantId, records: readonly SpendRecord[]) {
    this.recorded.push({ tenantId, records });
    return Promise.resolve();
  }
}

const call = (overrides: Partial<AgentCall> = {}): AgentCall => ({
  tenantId: TENANT,
  purpose: 'content.caption_draft',
  tier: 'standard',
  prompt: { instructions: 'You write captions.', task: 'Write three options.' },
  ...overrides,
});

describe('createAgentRuntime', () => {
  let gateway: FakeGateway;
  let spend: FakeSpend;
  let exporter: InMemorySpanExporter;
  const clock = new ManualClock('2026-12-01T03:00:00.000Z');

  const runtime = () =>
    createAgentRuntime({
      gateway,
      spend,
      clock,
      ids: new SequentialIdGenerator(),
      tracer: new TracerProvider({
        spanProcessors: [new SimpleSpanProcessor({ exporter })],
      }).getTracer('t'),
    });

  beforeEach(() => {
    gateway = new FakeGateway();
    spend = new FakeSpend();
    exporter = new InMemorySpanExporter();
  });

  describe('routing', () => {
    it.each([
      ['reasoning', 'claude-opus-5-5', 'high'],
      ['standard', 'claude-sonnet-5-5', 'medium'],
      ['bulk', 'claude-haiku-5-5', 'low'],
    ] as const)('sends the %s tier to %s at %s effort by default', async (tier, model, effort) => {
      await runtime().generateText(call({ tier }));
      expect(gateway.requests[0]).toMatchObject({ model, effort, maxTokens: 16_000 });
      expect(DEFAULT_EFFORT[tier]).toBe(effort);
    });

    it('honours an explicit effort and max tokens', async () => {
      await runtime().generateText(call({ effort: 'xhigh', maxTokens: 2_000 }));
      expect(gateway.requests[0]).toMatchObject({ effort: 'xhigh', maxTokens: 2_000 });
    });

    it('allows custom routes', async () => {
      await createAgentRuntime({
        gateway,
        spend,
        clock,
        ids: new SequentialIdGenerator(),
        routes: {
          reasoning: 'claude-opus-5-5',
          standard: 'claude-opus-5-5',
          bulk: 'claude-sonnet-5-5',
        },
      }).generateText(call({ tier: 'bulk' }));
      expect(gateway.requests[0]?.model).toBe('claude-sonnet-5-5');
    });
  });

  describe('validation (before any spend check or model call)', () => {
    it('accepts a purpose of exactly the maximum length', async () => {
      const purpose = `a.${'b'.repeat(MAX_PURPOSE_LENGTH - 2)}`;
      const result = await runtime().generateText(call({ purpose }));
      expect(result.ok).toBe(true);
    });

    it.each<[string, Partial<AgentCall>]>([
      ['purpose', { purpose: 'captions' }],
      ['purpose', { purpose: 'Content.Caption' }],
      ['purpose', { purpose: `a.${'b'.repeat(MAX_PURPOSE_LENGTH - 1)}` }],
      ['maxTokens', { maxTokens: 0 }],
      ['maxTokens', { maxTokens: 16_001 }],
      ['maxTokens', { maxTokens: 1.5 }],
      ['task', { prompt: { instructions: 'x', task: ' ' } }],
    ])('rejects an invalid %s', async (field, overrides) => {
      const result = await runtime().generateText(call(overrides));
      expect(result.ok ? undefined : result.error.details?.['field']).toBe(field);
      expect(spend.checks).toBe(0);
      expect(gateway.requests).toHaveLength(0);
    });
  });

  describe('budget guard', () => {
    it('never calls the model when the budget blocks', async () => {
      spend.allowed = err(new AppError('BUDGET_EXCEEDED', 'Monthly budget exceeded'));
      const result = await runtime().generateText(call());
      expect(result.ok ? undefined : result.error.code).toBe('BUDGET_EXCEEDED');
      expect(gateway.requests).toHaveLength(0);
      expect(exporter.getFinishedSpans()).toHaveLength(0);
    });
  });

  describe('successful calls', () => {
    it('returns the text with its cost and records spend per model iteration', async () => {
      const result = await runtime().generateText(call());
      // 1 000 × $2/M + 500 × $10/M = $0.007
      expect(result).toEqual({
        ok: true,
        value: {
          callId: '00000000-0000-7000-8000-000000000001',
          model: 'claude-sonnet-5-5',
          costMicros: 7_000n,
          usage: [iteration()],
          text: 'Three caption options…',
        },
      });
      expect(spend.recorded).toEqual([
        {
          tenantId: TENANT,
          records: [
            {
              provider: 'anthropic',
              referenceType: 'agent_call',
              model: 'claude-sonnet-5-5',
              tokens: 1_500,
              costMicros: 7_000n,
              estimated: false,
              occurredAt: clock.now(),
              callId: '00000000-0000-7000-8000-000000000001',
            },
          ],
        },
      ]);
    });

    it('prices a refusal fallback at the fallback model’s rates and flags unknown models as estimated', async () => {
      gateway.next = ok(
        response({
          servedModel: 'claude-opus-4-8',
          iterations: [
            iteration({ outputTokens: 10 }),
            iteration({ model: 'claude-opus-4-8', inputTokens: 0, outputTokens: 1_000_000 }),
          ],
        }),
      );
      const result = await runtime().generateText(call());
      expect(result.ok && result.value.model).toBe('claude-opus-4-8');
      expect(spend.recorded[0]?.records.map((r) => [r.model, r.estimated])).toEqual([
        ['claude-sonnet-5-5', false],
        ['claude-opus-4-8', true],
      ]);
      const span = exporter.getFinishedSpans()[0];
      expect(span?.attributes).toMatchObject({
        'agency.agent.fallback': true,
        'agency.agent.cost_estimated': true,
      });
    });

    it('traces the call without any prompt or completion content', async () => {
      await runtime().generateText(
        call({ prompt: { instructions: 'SECRET-INSTRUCTION', task: 'SECRET-TASK' } }),
      );
      const span = exporter.getFinishedSpans()[0];
      expect(span?.name).toBe('agent.generate');
      expect(span?.attributes).toMatchObject({
        'gen_ai.system': 'anthropic',
        'gen_ai.request.model': 'claude-sonnet-5-5',
        'gen_ai.response.model': 'claude-sonnet-5-5',
        'gen_ai.usage.input_tokens': 1_000,
        'gen_ai.usage.output_tokens': 500,
        'agency.agent.purpose': 'content.caption_draft',
        'agency.agent.cost_micros': 7_000,
        'agency.tenant_id': TENANT,
      });
      expect(JSON.stringify(span?.attributes)).not.toMatch(/SECRET|caption options/);
    });
  });

  describe('unusable answers are still billed', () => {
    it('returns MODEL_REFUSED on a refusal and records the spend', async () => {
      gateway.next = ok(response({ stopReason: 'refusal', text: '' }));
      const result = await runtime().generateText(call());
      expect(result.ok ? undefined : result.error.code).toBe('MODEL_REFUSED');
      expect(spend.recorded).toHaveLength(1);
      expect(exporter.getFinishedSpans()[0]?.status.message).toBe('MODEL_REFUSED');
    });

    it('returns MODEL_OUTPUT_INVALID when the output was truncated', async () => {
      gateway.next = ok(response({ stopReason: 'max_tokens' }));
      const result = await runtime().generateText(call());
      expect(result.ok ? undefined : result.error).toMatchObject({
        code: 'MODEL_OUTPUT_INVALID',
        details: { reason: 'truncated' },
      });
      expect(spend.recorded).toHaveLength(1);
    });

    it('returns MODEL_OUTPUT_INVALID when the text loops, without echoing the text', async () => {
      gateway.next = ok(response({ text: `สวัสดีค่ะ${'.ค่ะ'.repeat(12)}` }));
      const result = await runtime().generateText(call());
      expect(result.ok ? undefined : result.error).toMatchObject({
        code: 'MODEL_OUTPUT_INVALID',
        message: 'The model output repeats itself',
        details: { reason: 'degenerate_repetition', path: '', unitLength: 4, repeats: 12 },
      });
      expect(JSON.stringify(result.ok ? {} : result.error.details)).not.toContain('ค่ะ');
      expect(spend.recorded).toHaveLength(1);
    });
  });

  describe('provider failures', () => {
    it('returns a gateway error without recording spend', async () => {
      gateway.next = err(new AppError('DEPENDENCY_UNAVAILABLE', 'overloaded'));
      const result = await runtime().generateText(call());
      expect(result.ok ? undefined : result.error.code).toBe('DEPENDENCY_UNAVAILABLE');
      expect(spend.recorded).toHaveLength(0);
      expect(exporter.getFinishedSpans()[0]?.status.message).toBe('DEPENDENCY_UNAVAILABLE');
    });

    it('marks the span and rethrows an unexpected exception', async () => {
      gateway.next = new Error('socket exploded');
      await expect(runtime().generateText(call())).rejects.toThrow('socket exploded');
      expect(exporter.getFinishedSpans()[0]?.status.message).toBe('exception');
    });
  });

  describe('generateObject', () => {
    const Captions = z.object({ options: z.array(z.string()).min(1) });

    it('passes the schema to the gateway and returns the validated value', async () => {
      gateway.next = ok(response({ parsed: { options: ['ฟังเสียงที่ช่วยให้ใจสงบ'] } }));
      const result = await runtime().generateObject(call(), Captions);
      expect(gateway.requests[0]?.outputSchema).toBe(Captions);
      expect(result.ok && result.value.value).toEqual({ options: ['ฟังเสียงที่ช่วยให้ใจสงบ'] });
    });

    it.each([undefined, { options: [] }, { options: 'not-an-array' }])(
      'rejects output that does not match the schema (%#), still billing it',
      async (parsed) => {
        gateway.next = ok(response({ parsed }));
        const result = await runtime().generateObject(call(), Captions);
        expect(result.ok ? undefined : result.error).toMatchObject({
          code: 'MODEL_OUTPUT_INVALID',
          details: { reason: 'schema_mismatch' },
        });
        expect(spend.recorded).toHaveLength(1);
      },
    );

    it('rejects schema-valid output whose text loops, naming the field', async () => {
      gateway.next = ok(response({ parsed: { options: ['ok', `ค่ะ ${'ค่ะ '.repeat(9)}`] } }));
      const result = await runtime().generateObject(call(), Captions);
      expect(result.ok ? undefined : result.error).toMatchObject({
        code: 'MODEL_OUTPUT_INVALID',
        details: { reason: 'degenerate_repetition', path: 'options.1', unitLength: 4 },
      });
      expect(result.ok ? undefined : result.error.details?.['callId']).toEqual(expect.any(String));
      expect(spend.recorded).toHaveLength(1);
    });

    it('propagates failures before validation', async () => {
      spend.allowed = err(new AppError('BUDGET_EXCEEDED', 'blocked'));
      const result = await runtime().generateObject(call(), Captions);
      expect(result.ok ? undefined : result.error.code).toBe('BUDGET_EXCEEDED');
    });
  });
});
