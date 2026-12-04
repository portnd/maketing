import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import { beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { FakeRuntime } from '../../test/fake-runtime.js';
import { validProfile } from '../../test/fixtures.js';
import type { BrandDocumentId, BrandId, ChunkId } from '../domain/document.js';
import {
  ANSWER_INSTRUCTIONS,
  answerInstructions,
  brandAnswerSchema,
  createBrandAnswerer,
  MAX_ANSWER_ATTEMPTS,
  MAX_QUESTION_CHARS,
  type BrandSearch,
} from './brand-answerer.js';
import type { SearchHit } from './ports.js';

const TENANT = '00000000-0000-7000-8000-000000000001' as TenantId;
const BRAND = '00000000-0000-7000-8000-0000000000b1' as BrandId;
type Output = z.output<typeof brandAnswerSchema>;

const hit = (n: number): SearchHit => ({
  chunkId: `chunk-${String(n)}` as ChunkId,
  documentId: `doc-${String(n)}` as BrandDocumentId,
  documentTitle: `Doc ${String(n)}`,
  documentKind: 'faq',
  content: `content ${String(n)}`,
  score: 1 - n / 10,
});

describe('createBrandAnswerer', () => {
  let runtime: FakeRuntime<Output>;
  let hits: Result<readonly SearchHit[], AppError>;
  let searches: Parameters<BrandSearch>[0][];
  let answerer: ReturnType<typeof createBrandAnswerer>;

  beforeEach(() => {
    runtime = new FakeRuntime<Output>({
      answer: 'ราคา 3,500 บาทค่ะ',
      sourceNumbers: [2, 1, 2, 5],
      needsHuman: false,
      handoffReason: null,
    });
    hits = ok([hit(1), hit(2)]);
    searches = [];
    answerer = createBrandAnswerer({
      runtime,
      search: (query) => {
        searches.push(query);
        return Promise.resolve(hits);
      },
    });
  });

  it('retrieves, then answers from the sources with the question and profile as untrusted data', async () => {
    await answerer.answer({
      tenantId: TENANT,
      brandId: BRAND,
      question: ' ราคาเท่าไร ',
      profile: validProfile,
    });
    expect(searches).toEqual([{ tenantId: TENANT, brandId: BRAND, query: 'ราคาเท่าไร', limit: 5 }]);
    expect(runtime.calls[0]).toEqual({
      tenantId: TENANT,
      purpose: 'brand_brain.answer',
      tier: 'standard',
      prompt: {
        instructions: ANSWER_INSTRUCTIONS,
        task: 'Answer the question in the customer_question document.',
        untrusted: [
          { source: 'customer_question', content: 'ราคาเท่าไร' },
          { source: 'brand_profile', content: JSON.stringify(validProfile) },
          { source: 'source_1', content: 'Doc 1\n\ncontent 1' },
          { source: 'source_2', content: 'Doc 2\n\ncontent 2' },
        ],
      },
      maxTokens: 2_000,
    });
    expect(runtime.schemas[0]).toBe(brandAnswerSchema);
  });

  it("answers under the brand's playbook when its business model is given", async () => {
    await answerer.answer({
      tenantId: TENANT,
      brandId: BRAND,
      question: 'ติดโซลาร์แล้วคืนทุนกี่ปี',
      brand: { businessModel: 'quote_project' as const, claimPacks: ['financial_return' as const] },
    });
    expect(runtime.calls[0]?.prompt.instructions).toBe(
      answerInstructions({ businessModel: 'quote_project', claimPacks: ['financial_return'] }),
    );
  });

  it('returns the answer with de-duplicated, valid citations in the order used', async () => {
    const result = await answerer.answer({ tenantId: TENANT, brandId: BRAND, question: 'q' });
    expect(result).toEqual(
      ok({
        answer: 'ราคา 3,500 บาทค่ะ',
        needsHuman: false,
        handoffReason: null,
        citations: [hit(2), hit(1)],
        retrieved: [hit(1), hit(2)],
        call: { callId: 'call-1', model: 'claude-test', costMicros: 900n },
      }),
    );
  });

  it('omits the profile document when no profile is approved', async () => {
    await answerer.answer({ tenantId: TENANT, brandId: BRAND, question: 'q' });
    const sources = runtime.calls[0]?.prompt.untrusted?.map((document) => document.source);
    expect(sources).toEqual(['customer_question', 'source_1', 'source_2']);
  });

  it('reports a handoff, with a default reason when the model gives none', async () => {
    runtime = new FakeRuntime<Output>({
      answer: 'ทีมงานจะติดต่อกลับค่ะ',
      sourceNumbers: [],
      needsHuman: true,
      handoffReason: null,
    });
    answerer = createBrandAnswerer({ runtime, search: () => Promise.resolve(hits) });
    const result = await answerer.answer({
      tenantId: TENANT,
      brandId: BRAND,
      question: 'จองวันเสาร์',
    });
    expect(result.ok && result.value).toMatchObject({
      needsHuman: true,
      handoffReason: 'unspecified',
    });
  });

  it('hands off without a model call when nothing relevant is retrieved', async () => {
    hits = ok([]);
    const result = await answerer.answer({ tenantId: TENANT, brandId: BRAND, question: 'q' });
    expect(result.ok && result.value).toMatchObject({
      needsHuman: true,
      handoffReason: 'no_relevant_brand_content',
      citations: [],
    });
    expect(result.ok && 'call' in result.value).toBe(false);
    expect(runtime.calls).toHaveLength(0);
  });

  it('passes search and model failures through', async () => {
    hits = err(new AppError('NOT_FOUND', 'brand'));
    const notFound = await answerer.answer({ tenantId: TENANT, brandId: BRAND, question: 'q' });
    expect(notFound.ok ? undefined : notFound.error.code).toBe('NOT_FOUND');

    hits = ok([hit(1)]);
    runtime.next = err(new AppError('MODEL_REFUSED', 'no'));
    const refused = await answerer.answer({ tenantId: TENANT, brandId: BRAND, question: 'q' });
    expect(refused.ok ? undefined : refused.error.code).toBe('MODEL_REFUSED');
  });

  describe('citation invariant', () => {
    const output = (
      overrides: Partial<Output>,
      meta: { callId?: string; costMicros?: bigint } = {},
    ) =>
      ok({
        callId: 'call-x',
        model: 'claude-test',
        costMicros: 500n,
        usage: [],
        ...meta,
        value: {
          answer: 'ราคา 3,500 บาทค่ะ',
          sourceNumbers: [1],
          needsHuman: false,
          handoffReason: null,
          ...overrides,
        },
      });

    it.each([
      ['cites nothing', { sourceNumbers: [] }],
      ['cites only sources that were not retrieved', { sourceNumbers: [5] }],
    ])('regenerates an answer that %s, adding up the cost', async (_label, first) => {
      runtime.script = [output(first), output({}, { callId: 'call-2', costMicros: 700n })];
      const result = await answerer.answer({ tenantId: TENANT, brandId: BRAND, question: 'q' });
      expect(runtime.calls).toHaveLength(2);
      expect(result.ok && result.value.citations.map((c) => c.chunkId)).toEqual(['chunk-1']);
      expect(result.ok && result.value.call).toEqual({
        callId: 'call-2',
        model: 'claude-test',
        costMicros: 1_200n,
      });
    });

    it('refuses after the last attempt still cites nothing', async () => {
      runtime.next = output({ sourceNumbers: [] });
      const result = await answerer.answer({ tenantId: TENANT, brandId: BRAND, question: 'q' });
      expect(runtime.calls).toHaveLength(MAX_ANSWER_ATTEMPTS);
      expect(result.ok ? undefined : result.error).toMatchObject({
        code: 'MODEL_OUTPUT_INVALID',
        details: { reason: 'answer_without_sources', attempts: 2 },
      });
    });

    it('accepts a handoff without citations on the first attempt', async () => {
      runtime.next = output({ sourceNumbers: [], needsHuman: true, handoffReason: 'booking' });
      const result = await answerer.answer({ tenantId: TENANT, brandId: BRAND, question: 'q' });
      expect(runtime.calls).toHaveLength(1);
      expect(result.ok && result.value).toMatchObject({
        needsHuman: true,
        handoffReason: 'booking',
        citations: [],
      });
    });

    it('stops at a model failure on the retry', async () => {
      runtime.script = [output({ sourceNumbers: [] }), err(new AppError('BUDGET_EXCEEDED', 'cap'))];
      const result = await answerer.answer({ tenantId: TENANT, brandId: BRAND, question: 'q' });
      expect(result.ok ? undefined : result.error.code).toBe('BUDGET_EXCEEDED');
    });
  });

  it.each([' ', 'x'.repeat(MAX_QUESTION_CHARS + 1)])(
    'rejects the question %#',
    async (question) => {
      const result = await answerer.answer({ tenantId: TENANT, brandId: BRAND, question });
      expect(result.ok ? undefined : result.error.details?.['field']).toBe('question');
      expect(searches).toHaveLength(0);
    },
  );
});
