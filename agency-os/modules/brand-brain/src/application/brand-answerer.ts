import type { AgentRuntime, ModelTier, UntrustedDocument } from '@agency-os/agent-runtime';
import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import {
  appliesHealthGuard,
  resolvePlaybook,
  type BrandModelFacts,
} from '@agency-os/onboarding/contract';
import { z } from 'zod';
import type { BrandProfile } from '../domain/brand-profile.js';
import type { BrandId } from '../domain/document.js';
import type { SearchHit } from './ports.js';

/**
 * "Ask Brand Brain": answers a customer's question in the brand's voice using only retrieved
 * brand content, cites the sources it used, and hands off to a human when the sources do not
 * answer the question (Conversation Engine DoD: invented information = 0, handoff 100%).
 */

export const ANSWER_PURPOSE = 'brand_brain.answer';
export const MAX_QUESTION_CHARS = 1_000;
export const ANSWER_SOURCES = 5;
/** One regeneration when the model answers without citing a source. */
export const MAX_ANSWER_ATTEMPTS = 2;

export const brandAnswerSchema = z.object({
  answer: z.string().min(1).max(2_000),
  /** 1-based numbers of the source documents the answer relies on. */
  sourceNumbers: z.array(z.int().min(1).max(ANSWER_SOURCES)).max(ANSWER_SOURCES),
  needsHuman: z.boolean(),
  handoffReason: z.string().max(300).nullable(),
});

const ANSWER_INTRO = `You answer customers on behalf of a brand, in the brand's voice as described in the brand_profile document, and in the language the customer wrote in.
Rules:
- Use only facts from the source documents (source_1, source_2, ...). Never invent prices, dates, availability, places, offers or promises.`;
const HEALTH_CLAIMS = `- Never make medical or health claims, never guarantee results, and never contradict the guardrails in the brand_profile document.`;
const GENERAL_CLAIMS = `- Never guarantee results, never make a claim the guardrails in the brand_profile document forbid, and never contradict them.`;
const CITATIONS = `- List in sourceNumbers the numbers of every source you used. An answer that states any fact must cite at least one source.`;
const LEGACY_STAFF = `- If the sources do not answer the question, or the customer asks for something only staff can do (booking, changing or cancelling a specific date, discounts, complaints, payments), set needsHuman to true with a short handoffReason, and write a polite answer saying a team member will follow up. Otherwise set needsHuman to false and handoffReason to null.`;
const GENERAL_STAFF = `- If the sources do not answer the question, or the customer asks for something only staff can do (booking, changing or cancelling a specific date, a quotation or site survey, discounts, complaints, payments), set needsHuman to true with a short handoffReason, and write a polite answer saying a team member will follow up. Otherwise set needsHuman to false and handoffReason to null.`;
const HEALTH_HANDOFF = `- Questions about the customer's own health always need a human: an illness, symptom or condition, sleep problems, stress, anxiety or low mood, pregnancy, medication, or whether the service helps with or is safe for any of these. Set needsHuman to true. You may repeat general guidance the sources give, such as consulting a doctor first, but never describe health effects, not even ones customers mention in testimonials.`;
const FINANCIAL_RULE = `- Savings, payback, bills and returns: only as estimates the sources give, with what they depend on (for example โดยประมาณ, ขึ้นอยู่กับการใช้ไฟ). Never promise a payback period, a zero bill, a buyback or a return. A figure for the customer's own home or business needs a site survey or a quotation: set needsHuman to true.`;
const REGULATED_RULE = `- Never promise investment returns or profit, and never say anything is risk-free. Questions about the customer's own investment or finances need a human: set needsHuman to true.`;
const SHORT = `- Keep the answer short enough for a chat message.`;

/**
 * The answerer's instructions for a brand (ADR 0049): the health handoff only with the
 * health_wellness pack, estimate-only money talk with financial_return, no promised returns with
 * regulated_finance. A brand without a business model (legacy playbook) gets the instructions from
 * before playbooks, word for word.
 */
export function answerInstructions(facts: BrandModelFacts): string {
  const playbook = resolvePlaybook(facts);
  const health = appliesHealthGuard(playbook);
  return [
    ANSWER_INTRO,
    health ? HEALTH_CLAIMS : GENERAL_CLAIMS,
    CITATIONS,
    playbook.legacy ? LEGACY_STAFF : GENERAL_STAFF,
    ...(health ? [HEALTH_HANDOFF] : []),
    ...(playbook.claimPacks.includes('financial_return') ? [FINANCIAL_RULE] : []),
    ...(playbook.claimPacks.includes('regulated_finance') ? [REGULATED_RULE] : []),
    SHORT,
  ].join('\n');
}

/** The instructions for a brand without a business model (the legacy wellness playbook). */
export const ANSWER_INSTRUCTIONS = answerInstructions({ businessModel: null, claimPacks: [] });

const ANSWER_TASK = 'Answer the question in the customer_question document.';

export interface BrandAnswerRequest {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  /** Untrusted: the customer's own words. */
  readonly question: string;
  /** The brand's approved profile; omitted when none is approved yet. */
  readonly profile?: BrandProfile;
  /** How the brand sells (ADR 0049); omitted: the legacy playbook (wellness). */
  readonly brand?: BrandModelFacts | undefined;
}

export interface BrandAnswer {
  readonly answer: string;
  readonly needsHuman: boolean;
  readonly handoffReason: string | null;
  readonly citations: readonly SearchHit[];
  /** What retrieval returned, for transparency in review tools. */
  readonly retrieved: readonly SearchHit[];
  /**
   * The call that produced the answer; `costMicros` covers every attempt. Absent when no model
   * call was needed (nothing relevant was retrieved).
   */
  readonly call?: { readonly callId: string; readonly model: string; readonly costMicros: bigint };
}

export interface BrandAnswerer {
  answer(request: BrandAnswerRequest): Promise<Result<BrandAnswer, AppError>>;
}

export type BrandSearch = (query: {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly query: string;
  readonly limit: number;
}) => Promise<Result<readonly SearchHit[], AppError>>;

const NO_SOURCES_ANSWER = 'ขอบคุณสำหรับคำถามค่ะ ทีมงานจะติดต่อกลับเพื่อให้ข้อมูลที่ถูกต้องโดยเร็วที่สุด';

export function createBrandAnswerer(deps: {
  readonly runtime: AgentRuntime;
  readonly search: BrandSearch;
  readonly tier?: ModelTier;
}): BrandAnswerer {
  return {
    async answer(request) {
      const question = request.question.trim();
      if (question.length === 0 || question.length > MAX_QUESTION_CHARS) {
        return err(
          new AppError(
            'VALIDATION_FAILED',
            `Invalid question: must be 1–${String(MAX_QUESTION_CHARS)} characters`,
            { details: { field: 'question' } },
          ),
        );
      }
      const retrieved = await deps.search({
        tenantId: request.tenantId,
        brandId: request.brandId,
        query: question,
        limit: ANSWER_SOURCES,
      });
      if (!retrieved.ok) return retrieved;
      const hits = retrieved.value;
      if (hits.length === 0) {
        // Nothing to ground an answer in: hand off without spending on a model call.
        return ok({
          answer: NO_SOURCES_ANSWER,
          needsHuman: true,
          handoffReason: 'no_relevant_brand_content',
          citations: [],
          retrieved: [],
        });
      }

      const untrusted: UntrustedDocument[] = [
        { source: 'customer_question', content: question },
        ...(request.profile
          ? [{ source: 'brand_profile', content: JSON.stringify(request.profile) }]
          : []),
        ...hits.map((hit, index) => ({
          source: `source_${String(index + 1)}`,
          content: `${hit.documentTitle}\n\n${hit.content}`,
        })),
      ];
      // A grounded answer cites at least one source. An answer without one may be invented,
      // so it is regenerated once and then refused (a handoff needs no citation).
      const instructions = answerInstructions(
        request.brand ?? { businessModel: null, claimPacks: [] },
      );
      let costMicros = 0n;
      for (let attempt = 1; attempt <= MAX_ANSWER_ATTEMPTS; attempt += 1) {
        const result = await deps.runtime.generateObject(
          {
            tenantId: request.tenantId,
            purpose: ANSWER_PURPOSE,
            tier: deps.tier ?? 'standard',
            prompt: { instructions, task: ANSWER_TASK, untrusted },
            maxTokens: 2_000,
          },
          brandAnswerSchema,
        );
        if (!result.ok) return result;
        costMicros += result.value.costMicros;
        const output = result.value.value;
        const citations = [...new Set(output.sourceNumbers)]
          .map((number) => hits[number - 1])
          .filter((hit): hit is SearchHit => hit !== undefined);
        if (!output.needsHuman && citations.length === 0) continue;
        return ok({
          answer: output.answer,
          needsHuman: output.needsHuman,
          handoffReason: output.needsHuman ? (output.handoffReason ?? 'unspecified') : null,
          citations,
          retrieved: hits,
          call: { callId: result.value.callId, model: result.value.model, costMicros },
        });
      }
      return err(
        new AppError('MODEL_OUTPUT_INVALID', 'The model answered without citing a source', {
          details: { reason: 'answer_without_sources', attempts: MAX_ANSWER_ATTEMPTS },
        }),
      );
    },
  };
}
