import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeRuntime } from '../../test/fake-runtime.js';
import type { BrandId } from '../domain/connection.js';
import {
  ANALYST_ANSWER_INSTRUCTIONS,
  ANALYST_MAX_ROWS,
  ANALYST_QUERY_INSTRUCTIONS,
  createMarketingAnalyst,
  MAX_ANALYST_QUESTION_CHARS,
  type AnalystQueryResult,
} from './marketing-analyst.js';

const TENANT = '00000000-0000-7000-8000-000000000001' as TenantId;
const BRAND = '01938F3E-0000-7000-8000-0000000000B1' as BrandId;
const brand = BRAND.toLowerCase();
const GOOD_SQL = `SELECT sum(clicks) AS clicks FROM analytics_read.search_console_daily WHERE brand_id = '${brand}'`;

type Output =
  | { sql: string | null; cannotAnswer: string | null }
  | { answer: string; figures: { label: string; value: number }[] };

const planned = (sql: string | null, cannotAnswer: string | null = null) =>
  ok({
    callId: 'q',
    model: 'claude-test',
    costMicros: 100n,
    usage: [],
    value: { sql, cannotAnswer },
  });
const answered = (answer: string, figures: { label: string; value: number }[] = []) =>
  ok({
    callId: 'a',
    model: 'claude-test',
    costMicros: 200n,
    usage: [],
    value: { answer, figures },
  });

describe('marketing analyst', () => {
  let runtime: FakeRuntime<Output>;
  let queries: { tenantId: TenantId; sql: string; maxRows: number }[];
  let results: Result<AnalystQueryResult, AppError>[];

  const coverage = ok({
    rows: [
      {
        source: 'search_console',
        first_date: new Date('2026-11-01'),
        last_date: new Date('2026-11-28'),
      },
    ],
    truncated: false,
  });

  beforeEach(() => {
    runtime = new FakeRuntime<Output>({ answer: 'unused', figures: [] });
    queries = [];
    results = [coverage, ok({ rows: [{ clicks: 1234n }], truncated: false })];
  });

  const analyst = () =>
    createMarketingAnalyst({
      runtime,
      query: (tenantId, sql, options) => {
        queries.push({ tenantId, sql, maxRows: options.maxRows });
        return Promise.resolve(results.shift() ?? ok({ rows: [], truncated: false }));
      },
    });

  it('plans a query, runs it on the read path, then answers from the rows', async () => {
    runtime.script = [
      planned(GOOD_SQL),
      answered('คลิก 1,234 ครั้ง', [{ label: 'clicks', value: 1234 }]),
    ];
    const result = await analyst().answer({
      tenantId: TENANT,
      brandId: BRAND,
      question: ' คลิกกี่ครั้ง ',
    });

    expect(result).toEqual({
      ok: true,
      value: {
        answer: 'คลิก 1,234 ครั้ง',
        figures: [{ label: 'clicks', value: 1234 }],
        sql: GOOD_SQL,
        rowCount: 1,
        truncated: false,
        costMicros: 300n,
      },
    });
    expect(queries[0]?.sql).toContain(`brand_id = '${brand}'`);
    expect(queries[1]).toEqual({ tenantId: TENANT, sql: GOOD_SQL, maxRows: ANALYST_MAX_ROWS });

    const [plan, answer] = runtime.calls;
    expect(plan).toMatchObject({
      tenantId: TENANT,
      purpose: 'analytics.analyst_query',
      tier: 'standard',
      prompt: { instructions: ANALYST_QUERY_INSTRUCTIONS },
    });
    expect(plan?.prompt.task).toContain(`brand_id is '${brand}'`);
    expect(plan?.prompt.untrusted).toEqual([
      { source: 'customer_question', content: 'คลิกกี่ครั้ง' },
      {
        source: 'data_coverage',
        content: '[{"source":"search_console","first_date":"2026-11-01","last_date":"2026-11-28"}]',
      },
    ]);
    expect(answer).toMatchObject({
      purpose: 'analytics.analyst_answer',
      prompt: {
        instructions: ANALYST_ANSWER_INSTRUCTIONS,
        untrusted: [
          { source: 'customer_question', content: 'คลิกกี่ครั้ง' },
          { source: 'query', content: GOOD_SQL },
          { source: 'query_result', content: '[{"clicks":"1234"}]' },
        ],
      },
    });
    expect(answer?.prompt.task).not.toContain('cut off');
  });

  it('says the list is cut off when the rows were truncated', async () => {
    results = [coverage, ok({ rows: [{ clicks: 1 }], truncated: true })];
    runtime.script = [planned(GOOD_SQL), answered('…')];
    const result = await analyst().answer({ tenantId: TENANT, brandId: BRAND, question: 'top' });
    expect(runtime.calls[1]?.prompt.task).toContain('cut off');
    expect(result.ok && result.value.truncated).toBe(true);
  });

  it('declines without running anything when the data cannot answer', async () => {
    runtime.script = [planned(null, 'asks for personal data')];
    const result = await analyst().answer({
      tenantId: TENANT,
      brandId: BRAND,
      question: 'อีเมลลูกค้า',
    });
    expect(result).toMatchObject({
      ok: true,
      value: { cannotAnswer: 'asks for personal data', figures: [], rowCount: 0, costMicros: 100n },
    });
    expect(result.ok && result.value.answer).toContain('asks for personal data');
    expect(queries).toHaveLength(1); // coverage only
    expect(runtime.calls).toHaveLength(1);
  });

  it('gives a reason even when the model declines without one', async () => {
    runtime.script = [planned(null, null)];
    const result = await analyst().answer({ tenantId: TENANT, brandId: BRAND, question: 'x' });
    expect(result.ok && result.value.cannotAnswer).toBe('unspecified');
  });

  it('asks again when the query does not filter on the brand, showing what was wrong', async () => {
    const unscoped = 'SELECT sum(clicks) FROM analytics_read.search_console_daily';
    runtime.script = [planned(unscoped), planned(GOOD_SQL), answered('ok')];
    const result = await analyst().answer({ tenantId: TENANT, brandId: BRAND, question: 'x' });
    expect(result.ok).toBe(true);
    expect(queries.map((q) => q.sql)).not.toContain(unscoped);
    expect(runtime.calls[1]?.prompt.task).toContain('does not filter on brand_id');
    expect(runtime.calls[1]?.prompt.untrusted).toContainEqual({
      source: 'previous_query',
      content: unscoped,
    });
  });

  it('asks again with our explanation when the query is rejected', async () => {
    results = [
      coverage,
      err(new AppError('VALIDATION_FAILED', 'Query failed: a column in the query does not exist')),
      ok({ rows: [], truncated: false }),
    ];
    runtime.script = [planned(GOOD_SQL), planned(GOOD_SQL), answered('ไม่มีข้อมูล')];
    const result = await analyst().answer({ tenantId: TENANT, brandId: BRAND, question: 'x' });
    expect(result.ok && result.value.answer).toBe('ไม่มีข้อมูล');
    expect(runtime.calls[1]?.prompt.task).toContain('a column in the query does not exist');
  });

  it('gives up after the attempts run out', async () => {
    runtime.script = [planned('SELECT 1'), planned('SELECT 2')];
    expect(
      await analyst().answer({ tenantId: TENANT, brandId: BRAND, question: 'x' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'MODEL_OUTPUT_INVALID', details: { attempts: 2 } },
    });
  });

  it('stops on a failure that a new query cannot fix', async () => {
    results = [coverage, err(new AppError('INTERNAL', 'database down'))];
    runtime.script = [planned(GOOD_SQL)];
    expect(
      await analyst().answer({ tenantId: TENANT, brandId: BRAND, question: 'x' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL' },
    });
    expect(runtime.calls).toHaveLength(1);
  });

  it('passes model and coverage failures through', async () => {
    runtime.script = [err(new AppError('BUDGET_EXCEEDED', 'no budget'))];
    expect(
      await analyst().answer({ tenantId: TENANT, brandId: BRAND, question: 'x' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'BUDGET_EXCEEDED' },
    });

    runtime.script = [planned(GOOD_SQL), err(new AppError('MODEL_REFUSED', 'refused'))];
    results = [coverage, ok({ rows: [], truncated: false })];
    expect(
      await analyst().answer({ tenantId: TENANT, brandId: BRAND, question: 'x' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'MODEL_REFUSED' },
    });

    results = [err(new AppError('INTERNAL', 'down'))];
    expect(
      await analyst().answer({ tenantId: TENANT, brandId: BRAND, question: 'x' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL' },
    });
  });

  it.each(['', '   ', 'x'.repeat(MAX_ANALYST_QUESTION_CHARS + 1)])(
    'rejects the question %j before any call',
    async (question) => {
      expect(await analyst().answer({ tenantId: TENANT, brandId: BRAND, question })).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED', details: { field: 'question' } },
      });
      expect(queries).toEqual([]);
    },
  );

  it('rejects a brand id that is not a UUID, so it can never reach SQL', async () => {
    const result = await analyst().answer({
      tenantId: TENANT,
      brandId: "x' OR '1'='1" as BrandId,
      question: 'x',
    });
    expect(result).toMatchObject({ ok: false, error: { details: { field: 'brandId' } } });
    expect(queries).toEqual([]);
  });
});
