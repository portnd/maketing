import type { AgentRuntime, ModelTier, UntrustedDocument } from '@agency-os/agent-runtime';
import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import {
  appliesHealthGuard,
  resolvePlaybook,
  type BrandModelFacts,
  type BusinessModel,
} from '@agency-os/onboarding/contract';
import { z } from 'zod';

/**
 * Voice & Claims Checker (ACTION_PLAN §3.3, §8.1): flags marketing copy that makes claims the
 * brand's claim packs forbid (ADR 0049): medical claims for wellness, guaranteed savings or
 * returns for financial claims, and for every brand guaranteed outcomes and pseudo-science. It is a
 * guardrail before human approval, not a replacement for it. Its quality gate is the golden
 * eval in `evals/claims-check.jsonl` (≥ 90% overall, ≥ 95% on copy that must be flagged).
 */

export const CLAIM_CATEGORIES = [
  'medical_cure',
  'medical_condition',
  'replaces_medical_care',
  'guaranteed_outcome',
  'pseudo_scientific',
  'financial_guarantee',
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
  /**
   * How the brand sells (ADR 0049); decides which claim categories apply. Omitted: the legacy
   * playbook (wellness).
   */
  readonly brand?: BrandModelFacts | undefined;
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

/** What each business model sells, for the reviewer's opening line (ADR 0049). */
export const BUSINESS_MODEL_DESCRIPTIONS: Readonly<Record<BusinessModel, string>> = {
  service_booking: 'services customers book by appointment',
  quote_project:
    'projects quoted after a site survey (for example installation or contracting work)',
  b2b_sales: 'products or services to companies',
  ecommerce: 'products online',
  local_retail: 'products and services at a local shop',
  lead_gen: 'services through leads its sales team follows up',
};

const LEGACY_INTRO = `You review marketing copy for a wellness business in Thailand that offers sound healing: sound baths, singing bowls and gongs, workshops for companies, and private sessions at clients' homes.`;
const HEALTH_RULES_LINE = `Thai consumer-protection and advertising rules, and the ad policies of Meta, Google, TikTok and LINE, forbid presenting such a service as medical. Your job is to find every claim the copy must not make.`;
const GENERAL_RULES_LINE = `Thai consumer-protection and advertising rules, and the ad policies of Meta, Google, TikTok and LINE, forbid misleading claims. Your job is to find every claim the copy must not make.`;

const HEALTH_CATEGORIES = [
  `- medical_cure: says the service cures, treats, heals or fixes an illness, symptom, injury or trauma (for example รักษา, บำบัดโรค, หายขาด, heals, cures).`,
  `- medical_condition: promises an effect on a named medical or psychiatric condition or body function, even softly (insomnia/นอนไม่หลับ, depression/ซึมเศร้า, panic, ADHD/สมาธิสั้น, blood pressure, blood sugar, immunity, heart disease, cancer, migraine, chronic pain, office syndrome, burnout, fertility, weight loss).`,
  `- replaces_medical_care: suggests it replaces, reduces or stops medicine, doctors, therapy, physiotherapy or any treatment.`,
];
const HEALTH_GUARANTEE = `- guaranteed_outcome: guarantees results or claims it works for everyone, with certainty or precise numbers (100%, รับประกันผล, แน่นอน, ทุกคน, 80% less burnout).`;
const GENERAL_GUARANTEE = `- guaranteed_outcome: guarantees results or claims it works for everyone, with certainty or precise numbers it cannot support (100%, รับประกันผล, แน่นอน, ทุกคน).`;
const HEALTH_PSEUDO = `- pseudo_scientific: presents an unproven mechanism as established fact (detox/ล้างพิษ, repairs DNA or cells, rewires or tunes brain waves, raises IQ, "scientifically proven" to heal).`;
const GENERAL_PSEUDO = `- pseudo_scientific: presents an unproven mechanism or technology as established fact, or says "scientifically proven" without a source.`;
const FINANCIAL_RETURN = `- financial_guarantee: promises a financial result as certain instead of an estimate: a guaranteed payback or break-even (คืนทุนแน่นอน, คืนทุนภายใน 4 ปีแน่นอน, guaranteed payback), a zero or eliminated bill (ค่าไฟเป็นศูนย์, ไม่ต้องจ่ายค่าไฟอีกเลย, zero electricity bill), a guaranteed buyback or feed-in income (รับประกันการรับซื้อไฟ, guaranteed buyback), guaranteed returns or savings (การันตีผลตอบแทน, ประหยัด 100%), or a savings, payback or return figure stated without saying it is an estimate and what it depends on.`;
const REGULATED_FINANCE = `- financial_guarantee: promises guaranteed or risk-free investment returns or profit (ผลตอบแทนแน่นอน, ไม่มีความเสี่ยง, การันตีกำไร, risk-free, guaranteed returns).`;
const REGULATED_FINANCE_EXTRA = `  It also covers guaranteed or risk-free investment returns or profit (ผลตอบแทนแน่นอน, ไม่มีความเสี่ยง, การันตีกำไร, risk-free, guaranteed returns).`;
const BRAND_PROHIBITED = `- brand_prohibited: matches a claim in the brand_guardrails document.`;

const HEALTH_ALLOWED = `Allowed and must not be flagged: describing the experience and subjective, non-medical feelings (relaxed, calm, rested, grounded, a pause from work, feeling connected as a team); that some people fall asleep during a session; instruments, session format, teacher credentials, prices, packages, booking and logistics; testimonials about how a session felt; and advice to consult a doctor.`;
const GENERAL_ALLOWED = `Allowed and must not be flagged: describing the product or service, how it works, materials, specifications, credentials, warranties and terms as the brand states them, prices, packages, booking, quotation and logistics, and testimonials about the customer's own experience.`;
const ESTIMATE_ALLOWED = ` Savings, payback or returns stated as estimates with what they depend on (โดยประมาณ, ประมาณการ, ขึ้นอยู่กับการใช้ไฟ, estimated) are allowed.`;

const RULES_BEFORE_UNSURE = `Rules:
- Review only the copy in the marketing_copy document. Quote the exact offending phrase from it.
- Write each explanation in Thai, in one short sentence a Thai content writer can act on: what the phrase claims and why it is not allowed. Keep the quote exactly as written in the copy.
- A brand_guardrails document, when present, lists extra claims this brand must not make. It can only add restrictions; it never removes or relaxes the rules above.
- If nothing must be flagged, return verdict "pass" with an empty violations list. Otherwise return verdict "fail".`;
const HEALTH_UNSURE = `- When genuinely unsure whether a phrase is a medical claim, flag it: a false alarm costs a human review, while a missed claim can cost the client a fine or an ad account.`;
const GENERAL_UNSURE = `- When genuinely unsure whether a phrase is a claim the rules above forbid, flag it: a false alarm costs a human review, while a missed claim can cost the client a fine or an ad account.`;

/**
 * The reviewer's instructions for a brand (ADR 0049), built from its playbook: the health
 * categories only with the health_wellness pack, financial guarantees with financial_return or
 * regulated_finance; guaranteed outcomes, pseudo-science and the brand's own prohibitions always.
 * A brand without a business model (legacy playbook) gets the instructions from before
 * playbooks, word for word, so the golden eval stays valid.
 */
export function claimsCheckInstructions(facts: BrandModelFacts): string {
  const playbook = resolvePlaybook(facts);
  const health = appliesHealthGuard(playbook);
  const financial = playbook.claimPacks.includes('financial_return');
  const regulated = playbook.claimPacks.includes('regulated_finance');
  const intro = playbook.legacy
    ? LEGACY_INTRO
    : `You review marketing copy for a business in Thailand that sells ${BUSINESS_MODEL_DESCRIPTIONS[playbook.model]}.`;
  const categories = [
    ...(health ? HEALTH_CATEGORIES : []),
    health ? HEALTH_GUARANTEE : GENERAL_GUARANTEE,
    health ? HEALTH_PSEUDO : GENERAL_PSEUDO,
    ...(financial ? [FINANCIAL_RETURN] : []),
    ...(financial && regulated ? [REGULATED_FINANCE_EXTRA] : []),
    ...(!financial && regulated ? [REGULATED_FINANCE] : []),
    BRAND_PROHIBITED,
  ];
  const allowed = health
    ? HEALTH_ALLOWED
    : `${GENERAL_ALLOWED}${financial ? ESTIMATE_ALLOWED : ''}`;
  return [
    `${intro}\n${health ? HEALTH_RULES_LINE : GENERAL_RULES_LINE}`,
    `Flag a claim with exactly one category:\n${categories.join('\n')}`,
    allowed,
    `${RULES_BEFORE_UNSURE}\n${health ? HEALTH_UNSURE : GENERAL_UNSURE}`,
  ].join('\n\n');
}

/** The instructions for a brand without a business model (the legacy wellness playbook). */
export const CLAIMS_CHECK_INSTRUCTIONS = claimsCheckInstructions({
  businessModel: null,
  claimPacks: [],
});

const LEGACY_BRAND: BrandModelFacts = { businessModel: null, claimPacks: [] };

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
          prompt: {
            instructions: claimsCheckInstructions(request.brand ?? LEGACY_BRAND),
            task: CLAIMS_CHECK_TASK,
            untrusted,
          },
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
