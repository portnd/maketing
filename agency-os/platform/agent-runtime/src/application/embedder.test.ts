import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import { ManualClock, SequentialIdGenerator } from '@agency-os/testing';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createEmbedder,
  MAX_EMBED_TEXT_CHARS,
  MAX_EMBED_TEXTS_PER_CALL,
  type EmbedCall,
} from './embedder.js';
import type {
  EmbeddingGateway,
  EmbeddingGatewayRequest,
  EmbeddingGatewayResponse,
  SpendGuard,
  SpendRecord,
} from './ports.js';

const TENANT = '00000000-0000-7000-8000-000000000001' as TenantId;

/** A unit vector of the voyage-4 size pointing along `axis`. */
const unit = (axis = 0, dimensions = 1024) =>
  Array.from({ length: dimensions }, (_, index) => (index === axis ? 1 : 0));

class FakeEmbeddingGateway implements EmbeddingGateway {
  requests: EmbeddingGatewayRequest[] = [];
  /** Responses per request in order; the default echoes one unit vector per text. */
  responses: (Result<EmbeddingGatewayResponse, AppError> | Error)[] = [];
  embed(request: EmbeddingGatewayRequest) {
    this.requests.push(request);
    const next = this.responses.shift();
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(
      next ??
        ok({
          vectors: request.texts.map((_, index) => unit(index)),
          totalTokens: request.texts.length * 10,
        }),
    );
  }
}

class FakeSpend implements SpendGuard {
  allowed: Result<void, AppError> = ok(undefined);
  recorded: SpendRecord[] = [];
  assertAllowed() {
    return Promise.resolve(this.allowed);
  }
  record(_tenantId: TenantId, records: readonly SpendRecord[]) {
    this.recorded.push(...records);
    return Promise.resolve();
  }
}

describe('createEmbedder', () => {
  const clock = new ManualClock('2026-12-01T03:00:00.000Z');
  let gateway: FakeEmbeddingGateway;
  let spend: FakeSpend;
  let exporter: InMemorySpanExporter;
  let embedder: ReturnType<typeof createEmbedder>;

  const call = (overrides: Partial<EmbedCall> = {}): EmbedCall => ({
    tenantId: TENANT,
    purpose: 'brand_brain.document_embed',
    inputType: 'document',
    texts: ['เสียงบำบัดช่วยให้ผ่อนคลาย', 'Sound bath for teams'],
    ...overrides,
  });

  beforeEach(() => {
    gateway = new FakeEmbeddingGateway();
    spend = new FakeSpend();
    exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    embedder = createEmbedder({
      gateway,
      spend,
      clock,
      ids: new SequentialIdGenerator(),
      tracer: provider.getTracer('test'),
    });
  });

  it('embeds texts in order and records the provider-reported tokens at list price', async () => {
    const result = await embedder.embed(call());
    expect(result).toEqual(
      ok({
        model: 'voyage-4',
        dimensions: 1024,
        vectors: [unit(0), unit(1)],
        totalTokens: 20,
        costMicros: 2n,
      }),
    );
    expect(gateway.requests).toEqual([
      { model: 'voyage-4', inputType: 'document', texts: call().texts },
    ]);
    expect(spend.recorded).toEqual([
      {
        provider: 'voyage',
        referenceType: 'embedding_call',
        model: 'voyage-4',
        tokens: 20,
        costMicros: 2n,
        estimated: false,
        occurredAt: clock.now(),
        callId: '00000000-0000-7000-8000-000000000001',
      },
    ]);
  });

  it('passes the query input type through for search queries', async () => {
    await embedder.embed(call({ inputType: 'query', texts: ['ราคาเท่าไร'] }));
    expect(gateway.requests[0]?.inputType).toBe('query');
  });

  it('splits large calls into batches, records each, and concatenates vectors in order', async () => {
    const texts = Array.from({ length: 130 }, (_, index) => `text ${String(index)}`);
    gateway.responses = [
      ok({ vectors: texts.slice(0, 128).map(() => unit(5)), totalTokens: 1_280 }),
      ok({ vectors: [unit(6), unit(7)], totalTokens: 20 }),
    ];
    const result = await embedder.embed(call({ texts }));
    expect(gateway.requests.map((request) => request.texts.length)).toEqual([128, 2]);
    expect(result.ok && result.value.vectors.slice(-3)).toEqual([unit(5), unit(6), unit(7)]);
    expect(result.ok && result.value.totalTokens).toBe(1_300);
    expect(spend.recorded.map((record) => record.tokens)).toEqual([1_280, 20]);
  });

  it.each<[string, Partial<EmbedCall>]>([
    ['purpose', { purpose: 'embedding' }],
    ['texts', { texts: [] }],
    ['texts', { texts: Array.from({ length: MAX_EMBED_TEXTS_PER_CALL + 1 }, () => 'x') }],
    ['texts', { texts: ['ok', '   '] }],
    ['texts', { texts: ['x'.repeat(MAX_EMBED_TEXT_CHARS + 1)] }],
  ])('rejects an invalid %s before any spend check or provider call', async (field, overrides) => {
    let checked = false;
    spend.assertAllowed = () => {
      checked = true;
      return Promise.resolve(ok(undefined));
    };
    const result = await embedder.embed(call(overrides));
    expect(result.ok ? undefined : result.error.details?.['field']).toBe(field);
    expect(checked).toBe(false);
    expect(gateway.requests).toHaveLength(0);
  });

  it('accepts a text of exactly the maximum length', async () => {
    const result = await embedder.embed(call({ texts: ['x'.repeat(MAX_EMBED_TEXT_CHARS)] }));
    expect(result.ok).toBe(true);
  });

  it('fails closed when the budget check fails, without calling the provider', async () => {
    spend.allowed = err(new AppError('BUDGET_EXCEEDED', 'cap reached'));
    const result = await embedder.embed(call());
    expect(result.ok ? undefined : result.error.code).toBe('BUDGET_EXCEEDED');
    expect(gateway.requests).toHaveLength(0);
  });

  it('returns provider failures and keeps the spend of batches that already ran', async () => {
    const texts = Array.from({ length: 129 }, () => 'x');
    gateway.responses = [
      ok({ vectors: texts.slice(0, 128).map(() => unit()), totalTokens: 128 }),
      err(new AppError('DEPENDENCY_UNAVAILABLE', 'voyage 503')),
    ];
    const result = await embedder.embed(call({ texts }));
    expect(result.ok ? undefined : result.error.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(spend.recorded.map((record) => record.tokens)).toEqual([128]);
    expect(exporter.getFinishedSpans()[0]?.status.message).toBe('DEPENDENCY_UNAVAILABLE');
  });

  it.each([
    ['too few vectors', [unit()]],
    ['the wrong dimension', [unit(0, 512), unit(1, 512)]],
    ['a non-finite component', [unit(0).map((v, i) => (i === 3 ? Number.NaN : v)), unit(1)]],
    ['a vector that is not unit length', [unit(0).map((v) => v * 2), unit(1)]],
  ])('rejects a response with %s but still records its spend', async (_label, vectors) => {
    gateway.responses = [ok({ vectors, totalTokens: 7 })];
    const result = await embedder.embed(call());
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'MODEL_OUTPUT_INVALID',
      details: { reason: 'malformed_vectors' },
    });
    expect(spend.recorded.map((record) => record.tokens)).toEqual([7]);
  });

  it('traces the call without any text content', async () => {
    await embedder.embed(call());
    const [span] = exporter.getFinishedSpans();
    expect(span?.name).toBe('agent.embed');
    expect(span?.attributes).toMatchObject({
      'gen_ai.system': 'voyage',
      'gen_ai.operation.name': 'embeddings',
      'gen_ai.request.model': 'voyage-4',
      'gen_ai.usage.input_tokens': 20,
      'agency.agent.purpose': 'brand_brain.document_embed',
      'agency.embedding.input_type': 'document',
      'agency.embedding.texts': 2,
      'agency.tenant_id': TENANT,
    });
    expect(JSON.stringify(span?.attributes)).not.toContain('ผ่อนคลาย');
  });

  it('marks the span and rethrows when the gateway throws', async () => {
    gateway.responses = [new Error('socket hang up')];
    await expect(embedder.embed(call())).rejects.toThrow('socket hang up');
    expect(exporter.getFinishedSpans()[0]?.status.message).toBe('exception');
  });
});
