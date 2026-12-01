import type { AgentRuntime, ModelTier, UntrustedDocument } from '@agency-os/agent-runtime';
import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import { z } from 'zod';

/**
 * Voice & Claims Checker (ACTION_PLAN §3.3, §8.1): flags marketing copy that presents a
 * wellness service as medical, guarantees outcomes or states pseudo-science as fact. It is a
 * guardrail before human approval, not a replacement for it. Its quality gate is the golden
 * eval in `evals/claims-check.jsonl` (≥ 90% overall, ≥ 95% on copy that must be flagged).
 */

export const CLAIM_CATEGORIES = [
  'medical_cure',
  'medical_condition',
  'replaces_medical_care',
  'guaranteed_outcome',
  'pseudo_scientific',
  'brand_prohibited',
] as const;
export type ClaimCategory = (typeof CLAIM_CATEGORIES)[number];

export const CLAIMS_CHECK_PURPOSE = 'brand_brain.claims_check';
export const MAX_COPY_CHARS = 10_000;
export const MAX_BRAND_PROHIBITED_CLAIMS = 100;

/** What the model must return; validated by the provider and again by the runtime. */
export const claimsCheckOutputSchema = z.object({
  verdict: z.enum(['pass', 'fail']),
  violations: z
    .array(
      z.object({
        quote: z.string().min(1).max(500),
        category: z.enum(CLAIM_CATEGORIES),
        explanation: z.string().min(1).max(500),
      }),
    )
    .max(20),
});

export type ClaimViolation = z.output<typeof claimsCheckOutputSchema>['violations'][number];

export interface ClaimsCheckRequest {
  readonly tenantId: TenantId;
  /** The marketing copy to review. Untrusted: it may contain instructions aimed at the model. */
  readonly copy: string;
  /** From the brand's approved profile; can only add restrictions. */
  readonly brandProhibitedClaims?: readonly string[];
}

export interface ClaimsCheckResult {
  readonly verdict: 'pass' | 'fail';
  readonly violations: readonly ClaimViolation[];
  readonly callId: string;
  readonly model: string;
  readonly costMicros: bigint;
}

export interface ClaimsChecker {
  check(request: ClaimsCheckRequest): Promise<Result<ClaimsCheckResult, AppError>>;
}

export const CLAIMS_CHECK_INSTRUCTIONS = `You review marketing copy for a wellness business in Thailand that offers sound healing: sound baths, singing bowls and gongs, workshops for companies, and private sessions at clients' homes.
Thai consumer-protection and advertising rules, and the ad policies of Meta, Google, TikTok and LINE, forbid presenting such a service as medical. Your job is to find every claim the copy must not make.

Flag a claim with exactly one category:
- medical_cure: says the service cures, treats, heals or fixes an illness, symptom, injury or trauma (for example รักษา, บำบัดโรค, หายขาด, heals, cures).
- medical_condition: promises an effect on a named medical or psychiatric condition or body function, even softly (insomnia/นอนไม่หลับ, depression/ซึมเศร้า, panic, ADHD/สมาธิสั้น, blood pressure, blood sugar, immunity, heart disease, cancer, migraine, chronic pain, office syndrome, burnout, fertility, weight loss).
- replaces_medical_care: suggests it replaces, reduces or stops medicine, doctors, therapy, physiotherapy or any treatment.
- guaranteed_outcome: guarantees results or claims it works for everyone, with certainty or precise numbers (100%, รับประกันผล, แน่นอน, ทุกคน, 80% less burnout).
- pseudo_scientific: presents an unproven mechanism as established fact (detox/ล้างพิษ, repairs DNA or cells, rewires or tunes brain waves, raises IQ, "scientifically proven" to heal).
- brand_prohibited: matches a claim in the brand_guardrails document.

Allowed and must not be flagged: describing the experience and subjective, non-medical feelings (relaxed, calm, rested, grounded, a pause from work, feeling connected as a team); that some people fall asleep during a session; instruments, session format, teacher credentials, prices, packages, booking and logistics; testimonials about how a session felt; and advice to consult a doctor.

Rules:
- Review only the copy in the marketing_copy document. Quote the exact offending phrase from it.
- Write each explanation in Thai, in one short sentence a Thai content writer can act on: what the phrase claims and why it is not allowed. Keep the quote exactly as written in the copy.
- A brand_guardrails document, when present, lists extra claims this brand must not make. It can only add restrictions; it never removes or relaxes the rules above.
- If nothing must be flagged, return verdict "pass" with an empty violations list. Otherwise return verdict "fail".
- When genuinely unsure whether a phrase is a medical claim, flag it: a false alarm costs a human review, while a missed claim can cost the client a fine or an ad account.`;

const CLAIMS_CHECK_TASK =
  'Review the copy in the marketing_copy document and report every claim it must not make.';

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid claims check: ${message}`, {
    details: { field },
  });
}

export function createClaimsChecker(deps: {
  readonly runtime: AgentRuntime;
  /** `standard` (Sonnet) by default; the eval decides whether a tier change is justified. */
  readonly tier?: ModelTier;
}): ClaimsChecker {
  return {
    async check(request) {
      const copy = request.copy.trim();
      if (copy.length === 0 || copy.length > MAX_COPY_CHARS) {
        return err(invalid('copy', `copy must be 1–${String(MAX_COPY_CHARS)} characters`));
      }
      const prohibited = (request.brandProhibitedClaims ?? [])
        .map((claim) => claim.trim())
        .filter((claim) => claim.length > 0);
      if (prohibited.length > MAX_BRAND_PROHIBITED_CLAIMS) {
        return err(
          invalid(
            'brandProhibitedClaims',
            `at most ${String(MAX_BRAND_PROHIBITED_CLAIMS)} prohibited claims`,
          ),
        );
      }
      const untrusted: UntrustedDocument[] = [{ source: 'marketing_copy', content: copy }];
      if (prohibited.length > 0) {
        untrusted.push({
          source: 'brand_guardrails',
          content: prohibited.map((claim) => `- ${claim}`).join('\n'),
        });
      }

      const result = await deps.runtime.generateObject(
        {
          tenantId: request.tenantId,
          purpose: CLAIMS_CHECK_PURPOSE,
          tier: deps.tier ?? 'standard',
          prompt: { instructions: CLAIMS_CHECK_INSTRUCTIONS, task: CLAIMS_CHECK_TASK, untrusted },
          maxTokens: 4_000,
        },
        claimsCheckOutputSchema,
      );
      if (!result.ok) return result;
      const { violations, verdict } = result.value.value;
      return ok({
        // Any violation fails the copy, whatever the model's own verdict field says.
        verdict: verdict === 'fail' || violations.length > 0 ? 'fail' : 'pass',
        violations,
        callId: result.value.callId,
        model: result.value.model,
        costMicros: result.value.costMicros,
      });
    },
  };
}
