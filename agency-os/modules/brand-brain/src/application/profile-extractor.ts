import type { AgentRuntime, ModelTier, UntrustedDocument } from '@agency-os/agent-runtime';
import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import {
  appliesHealthGuard,
  prohibitedClaimSeeds,
  resolvePlaybook,
  type BrandModelFacts,
} from '@agency-os/onboarding/contract';
import { brandProfileSchema, type BrandProfile } from '../domain/brand-profile.js';

/**
 * Drafts a structured BrandProfile from the brand's own documents. The result is always a
 * draft: a human (client + Creative Director) approves it before any agent relies on it.
 */

export const PROFILE_EXTRACT_PURPOSE = 'brand_brain.profile_extract';
export const MAX_EXTRACT_DOCUMENTS = 40;
/** Keeps one extraction well inside the prompt limit and predictable in cost. */
export const MAX_EXTRACT_CHARS = 120_000;
/** One regeneration when the model returns a hollow profile (see `isHollow`). */
export const MAX_EXTRACT_ATTEMPTS = 2;

/**
 * No offers, no audiences and no service areas: a profile that says nothing about the business.
 * The model occasionally returns one for a corpus that clearly lists services (seen in the eval);
 * a brand whose documents genuinely say nothing extractable is better sent back to a person.
 */
export function isHollow(profile: BrandProfile): boolean {
  return (
    profile.offers.length === 0 &&
    profile.audiences.length === 0 &&
    profile.serviceAreas.length === 0
  );
}

const PROFILE_BEFORE_CLAIMS = `You build a structured brand profile for a marketing agency from the brand's own documents (services, website pages, FAQs, testimonials, policies).
Fill every field from what the documents state. Rules:
- Use only facts in the documents. Never invent prices, places, offers, credentials or claims. Leave optional fields out and lists empty when the documents say nothing.
- Prices are integer minor units (satang for THB: 15,000 baht is 1500000) with an ISO currency code and the unit the price is for.
- identity.positioning: one or two sentences on who the brand serves and why it is different, in the brand's main language.
- voice: traits as short adjectives in the brand's language, formality from how the documents address customers, preferredTerms the brand actually uses, avoidTerms it avoids or should avoid, languages it writes in.`;
const LEGACY_CLAIMS = `- guardrails.prohibitedClaims: claims this brand must never make. For any health, wellness or beauty service this always includes curing or treating illness, effects on named medical conditions, replacing medical care and guaranteed results. Add any limits the documents state themselves.`;
const HEALTH_SENTENCE = `It always includes curing or treating illness, effects on named medical conditions, replacing medical care and guaranteed results.`;
const FINANCIAL_SENTENCE = `It always includes savings, payback or returns stated as certain instead of an estimate.`;
const PROFILE_AFTER_CLAIMS = `- guardrails.requiredDisclaimers: disclaimers the documents already use, or that its claims require.
- Never copy customers' names or personal details into the profile.`;

/**
 * The drafting instructions for a brand (ADR 0049): prohibitedClaims are seeded from its business
 * model and claim packs (with the wellness guidance under health_wellness). A brand without a
 * business model (legacy playbook) gets the instructions from before playbooks, word for word.
 */
export function profileExtractInstructions(facts: BrandModelFacts): string {
  const playbook = resolvePlaybook(facts);
  if (playbook.legacy)
    return [PROFILE_BEFORE_CLAIMS, LEGACY_CLAIMS, PROFILE_AFTER_CLAIMS].join('\n');
  const seeds = prohibitedClaimSeeds(playbook);
  const claims = [
    '- guardrails.prohibitedClaims: claims this brand must never make.',
    ...(appliesHealthGuard(playbook) ? [HEALTH_SENTENCE] : []),
    ...(playbook.claimPacks.includes('financial_return') ? [FINANCIAL_SENTENCE] : []),
    ...(seeds.length > 0
      ? [`Always include these, in the brand's languages: ${seeds.join('; ')}.`]
      : []),
    'Add any limits the documents state themselves.',
  ].join(' ');
  return [PROFILE_BEFORE_CLAIMS, claims, PROFILE_AFTER_CLAIMS].join('\n');
}

/** The instructions for a brand without a business model (the legacy wellness playbook). */
export const PROFILE_EXTRACT_INSTRUCTIONS = profileExtractInstructions({
  businessModel: null,
  claimPacks: [],
});

const PROFILE_EXTRACT_TASK =
  'Build the brand profile for the brand named in the brand_name document from the brand_document documents.';

export interface SourceDocument {
  /** A document kind (see DOCUMENT_KINDS); only used as a label in the prompt. */
  readonly kind: string;
  readonly title: string;
  readonly text: string;
}

export interface ProfileExtractRequest {
  readonly tenantId: TenantId;
  readonly brandName: string;
  readonly documents: readonly SourceDocument[];
  /** How the brand sells (ADR 0049); omitted: the legacy playbook (wellness). */
  readonly brand?: BrandModelFacts | undefined;
}

export interface ProfileExtractResult {
  readonly profile: BrandProfile;
  readonly callId: string;
  readonly model: string;
  readonly costMicros: bigint;
}

export interface ProfileExtractor {
  extract(request: ProfileExtractRequest): Promise<Result<ProfileExtractResult, AppError>>;
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid profile extraction: ${message}`, {
    details: { field },
  });
}

export function createProfileExtractor(deps: {
  readonly runtime: AgentRuntime;
  /** `reasoning` by default: one careful call that a human then reviews. */
  readonly tier?: ModelTier;
}): ProfileExtractor {
  return {
    async extract(request) {
      const brandName = request.brandName.trim();
      if (brandName.length === 0 || brandName.length > 200) {
        return err(invalid('brandName', 'brandName must be 1–200 characters'));
      }
      const documents = request.documents.filter((document) => document.text.trim().length > 0);
      if (documents.length === 0 || documents.length > MAX_EXTRACT_DOCUMENTS) {
        return err(
          invalid(
            'documents',
            `documents must contain 1–${String(MAX_EXTRACT_DOCUMENTS)} non-empty texts`,
          ),
        );
      }
      const totalChars = documents.reduce((sum, document) => sum + document.text.length, 0);
      if (totalChars > MAX_EXTRACT_CHARS) {
        return err(
          invalid(
            'documents',
            `documents must total at most ${String(MAX_EXTRACT_CHARS)} characters`,
          ),
        );
      }

      const untrusted: UntrustedDocument[] = [
        { source: 'brand_name', content: brandName },
        ...documents.map((document) => ({
          source: 'brand_document',
          content: `[${document.kind}] ${document.title}\n\n${document.text}`,
        })),
      ];
      const instructions = profileExtractInstructions(
        request.brand ?? { businessModel: null, claimPacks: [] },
      );
      let costMicros = 0n;
      for (let attempt = 1; attempt <= MAX_EXTRACT_ATTEMPTS; attempt += 1) {
        const result = await deps.runtime.generateObject(
          {
            tenantId: request.tenantId,
            purpose: PROFILE_EXTRACT_PURPOSE,
            tier: deps.tier ?? 'reasoning',
            prompt: {
              instructions,
              task: PROFILE_EXTRACT_TASK,
              untrusted,
            },
            maxTokens: 8_000,
          },
          brandProfileSchema,
        );
        if (!result.ok) return result;
        costMicros += result.value.costMicros;
        if (isHollow(result.value.value)) continue;
        return ok({
          profile: result.value.value,
          callId: result.value.callId,
          model: result.value.model,
          costMicros,
        });
      }
      return err(
        new AppError('MODEL_OUTPUT_INVALID', 'The model returned an empty brand profile', {
          details: { reason: 'empty_profile', attempts: MAX_EXTRACT_ATTEMPTS },
        }),
      );
    },
  };
}
