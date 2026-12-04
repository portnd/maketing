import type { AgentCall, AgentObjectResult, AgentRuntime } from '@agency-os/agent-runtime';
import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import { beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  CLAIMS_CHECK_INSTRUCTIONS,
  claimsCheckInstructions,
  claimsCheckOutputSchema,
  createClaimsChecker,
  MAX_BRAND_PROHIBITED_CLAIMS,
  MAX_COPY_CHARS,
} from './claims-checker.js';

const TENANT = '00000000-0000-7000-8000-000000000001' as TenantId;
type Output = z.output<typeof claimsCheckOutputSchema>;

class FakeRuntime implements AgentRuntime {
  calls: AgentCall[] = [];
  schemas: unknown[] = [];
  next: Result<AgentObjectResult<Output>, AppError> = ok({
    callId: 'call-1',
    model: 'claude-sonnet-5-5',
    costMicros: 1_200n,
    usage: [],
    value: { verdict: 'pass', violations: [] },
  });
  generateText(): never {
    throw new Error('not used');
  }
  generateObject<S extends z.ZodType>(call: AgentCall, schema: S) {
    this.calls.push(call);
    this.schemas.push(schema);
    return Promise.resolve(this.next as Result<AgentObjectResult<z.output<S>>, AppError>);
  }
}

const violation = {
  quote: 'รักษาโรคนอนไม่หลับ',
  category: 'medical_cure' as const,
  explanation: 'Claims to cure insomnia.',
};

describe('createClaimsChecker', () => {
  let runtime: FakeRuntime;
  let checker: ReturnType<typeof createClaimsChecker>;

  beforeEach(() => {
    runtime = new FakeRuntime();
    checker = createClaimsChecker({ runtime });
  });

  it('sends the copy as untrusted data under the fixed policy, with the output schema', async () => {
    await checker.check({ tenantId: TENANT, copy: '  ผ่อนคลายกับเสียงขัน  ' });
    expect(runtime.calls).toEqual([
      {
        tenantId: TENANT,
        purpose: 'brand_brain.claims_check',
        tier: 'standard',
        prompt: {
          instructions: CLAIMS_CHECK_INSTRUCTIONS,
          task: 'Review the copy in the marketing_copy document and report every claim it must not make.',
          untrusted: [{ source: 'marketing_copy', content: 'ผ่อนคลายกับเสียงขัน' }],
        },
        maxTokens: 4_000,
      },
    ]);
    expect(runtime.schemas[0]).toBe(claimsCheckOutputSchema);
  });

  it('passes brand prohibitions as a separate data document, never inside the instructions', async () => {
    await checker.check({
      tenantId: TENANT,
      copy: 'ลดน้ำหนัก',
      brandProhibitedClaims: [' ช่วยลดน้ำหนัก ', '', 'ศาสตร์ศักดิ์สิทธิ์'],
    });
    const prompt = runtime.calls[0]?.prompt;
    expect(prompt?.untrusted?.[1]).toEqual({
      source: 'brand_guardrails',
      content: '- ช่วยลดน้ำหนัก\n- ศาสตร์ศักดิ์สิทธิ์',
    });
    expect(prompt?.instructions).not.toContain('ลดน้ำหนัก');
  });

  it("reviews against the brand's playbook when its business model is given", async () => {
    await checker.check({
      tenantId: TENANT,
      copy: 'คืนทุนแน่นอน',
      brand: { businessModel: 'quote_project' as const, claimPacks: ['financial_return' as const] },
    });
    expect(runtime.calls[0]?.prompt.instructions).toBe(
      claimsCheckInstructions({ businessModel: 'quote_project', claimPacks: ['financial_return'] }),
    );
    expect(runtime.calls[0]?.prompt.instructions).not.toBe(CLAIMS_CHECK_INSTRUCTIONS);
  });

  it('uses the configured tier', async () => {
    await createClaimsChecker({ runtime, tier: 'reasoning' }).check({
      tenantId: TENANT,
      copy: 'x',
    });
    expect(runtime.calls[0]?.tier).toBe('reasoning');
  });

  it('returns a pass with call metadata', async () => {
    expect(await checker.check({ tenantId: TENANT, copy: 'x' })).toEqual(
      ok({
        verdict: 'pass',
        violations: [],
        callId: 'call-1',
        model: 'claude-sonnet-5-5',
        costMicros: 1_200n,
      }),
    );
  });

  it.each([
    ['a fail with violations', 'fail', [violation], 'fail'],
    ['a pass that still lists a violation', 'pass', [violation], 'fail'],
    ['a fail without violations', 'fail', [], 'fail'],
  ] as const)('treats %s as a fail', async (_label, verdict, violations, expected) => {
    runtime.next = ok({
      callId: 'c',
      model: 'm',
      costMicros: 1n,
      usage: [],
      value: { verdict, violations: [...violations] },
    });
    const result = await checker.check({ tenantId: TENANT, copy: 'x' });
    expect(result.ok && result.value.verdict).toBe(expected);
  });

  it('passes runtime failures through unchanged', async () => {
    runtime.next = err(new AppError('BUDGET_EXCEEDED', 'cap'));
    const result = await checker.check({ tenantId: TENANT, copy: 'x' });
    expect(result.ok ? undefined : result.error.code).toBe('BUDGET_EXCEEDED');
  });

  it.each([
    ['copy', { copy: '   ' }],
    ['copy', { copy: 'x'.repeat(MAX_COPY_CHARS + 1) }],
    [
      'brandProhibitedClaims',
      {
        copy: 'x',
        brandProhibitedClaims: Array.from({ length: MAX_BRAND_PROHIBITED_CLAIMS + 1 }, () => 'y'),
      },
    ],
  ])('rejects an invalid %s without calling the model', async (field, overrides) => {
    const result = await checker.check({ tenantId: TENANT, ...overrides });
    expect(result.ok ? undefined : result.error.details?.['field']).toBe(field);
    expect(runtime.calls).toHaveLength(0);
  });

  it('accepts copy of exactly the maximum length', async () => {
    expect((await checker.check({ tenantId: TENANT, copy: 'x'.repeat(MAX_COPY_CHARS) })).ok).toBe(
      true,
    );
  });
});
