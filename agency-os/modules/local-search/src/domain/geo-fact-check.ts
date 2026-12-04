import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { GEO_ASSISTANTS } from '@agency-os/web/contract';
import { deidentifyReviewText } from './deidentify.js';
import type { ActorRef, BrandId, GeoFactCheckId } from './ids.js';
import {
  charLength,
  cleanText,
  conflict,
  invalid,
  oneOf,
  pastDate,
  requiredText,
} from './validation.js';

/**
 * GEO fact checks (ADR 0050, ACTION_PLAN §8.6): beyond whether an AI assistant mentions the
 * brand (the research GEO baseline, ADR 0044/0047), whether what it says matches the approved
 * Brand Profile (prices, services, areas, hours, contact, claims). A wrong answer gets the fix
 * proposed at its source (the website, the Google Business Profile, a listing), because the
 * assistant itself cannot be edited. The answer excerpt is de-identified and stays untrusted data.
 */

export const FACT_TOPICS = [
  'price',
  'service',
  'area',
  'hours',
  'contact',
  'claim',
  'other',
] as const;
export type FactTopic = (typeof FACT_TOPICS)[number];

export const VERDICTS = ['accurate', 'inaccurate', 'outdated', 'unsupported_claim'] as const;
export type Verdict = (typeof VERDICTS)[number];

export const FIX_TARGETS = [
  'website',
  'google_business_profile',
  'brand_profile',
  'social_profile',
  'third_party_listing',
  'other',
] as const;
export type FixTarget = (typeof FIX_TARGETS)[number];

export const FACT_CHECK_STATUSES = ['open', 'fixed', 'no_action'] as const;
export type FactCheckStatus = (typeof FACT_CHECK_STATUSES)[number];

export { GEO_ASSISTANTS };
export type GeoAssistant = (typeof GEO_ASSISTANTS)[number];

export const MAX_GEO_QUESTION_CHARS = 300;
export const MAX_ANSWER_EXCERPT_CHARS = 1_000;
export const MAX_PROFILE_FACT_CHARS = 500;
export const MAX_FIX_CHARS = 1_000;
export const MAX_FACT_NOTE_CHARS = 1_000;
/** An answer is checked while it is fresh; assistants change their answers. */
export const MAX_ANSWER_AGE_DAYS = 90;

export interface GeoFactCheck {
  readonly id: GeoFactCheckId;
  readonly brandId: BrandId;
  readonly observationId: string | null;
  readonly assistant: GeoAssistant;
  readonly observedOn: string;
  readonly question: string;
  readonly answerExcerpt: string;
  readonly topic: FactTopic;
  readonly profileFact: string;
  readonly verdict: Verdict;
  readonly proposedFix: string | null;
  readonly fixTarget: FixTarget | null;
  readonly status: FactCheckStatus;
  readonly resolvedBy: string | null;
  readonly resolvedAt: Date | null;
  readonly resolutionNote: string | null;
  readonly createdBy: ActorRef;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface GeoFactCheckInput {
  readonly observationId?: string | null | undefined;
  readonly assistant: string;
  readonly observedOn: string;
  readonly question: string;
  readonly answerExcerpt: string;
  readonly topic: string;
  readonly profileFact: string;
  readonly verdict: string;
  readonly proposedFix?: string | null | undefined;
  readonly fixTarget?: string | null | undefined;
}

export type GeoFactCheckFields = Pick<
  GeoFactCheck,
  | 'observationId'
  | 'assistant'
  | 'observedOn'
  | 'question'
  | 'answerExcerpt'
  | 'topic'
  | 'profileFact'
  | 'verdict'
  | 'proposedFix'
  | 'fixTarget'
  | 'status'
>;

const ENTITY = 'GEO fact check';

/**
 * Checks a fact check: a known assistant, a recent date, the question, the answer excerpt
 * (de-identified), the topic, what the approved profile says and the verdict. A wrong answer
 * needs a proposed fix and where to make it; an accurate one has neither and needs no action.
 */
export function validateGeoFactCheck(
  input: GeoFactCheckInput,
  now: Date,
): Result<GeoFactCheckFields, AppError> {
  if (!oneOf(GEO_ASSISTANTS, input.assistant)) {
    return err(
      invalid(ENTITY, 'assistant', `assistant must be one of ${GEO_ASSISTANTS.join(', ')}`),
    );
  }
  const observedOn = pastDate(ENTITY, 'observedOn', input.observedOn, now, MAX_ANSWER_AGE_DAYS);
  if (!observedOn.ok) return observedOn;
  const question = requiredText(ENTITY, 'question', input.question, MAX_GEO_QUESTION_CHARS);
  if (!question.ok) return question;
  const answer = deidentifyReviewText(cleanText(input.answerExcerpt)).text;
  if (answer === '' || charLength(answer) > MAX_ANSWER_EXCERPT_CHARS) {
    return err(
      invalid(
        ENTITY,
        'answerExcerpt',
        `answerExcerpt must be 1–${String(MAX_ANSWER_EXCERPT_CHARS)} characters`,
      ),
    );
  }
  if (!oneOf(FACT_TOPICS, input.topic)) {
    return err(invalid(ENTITY, 'topic', `topic must be one of ${FACT_TOPICS.join(', ')}`));
  }
  const profileFact = requiredText(
    ENTITY,
    'profileFact',
    input.profileFact,
    MAX_PROFILE_FACT_CHARS,
  );
  if (!profileFact.ok) return profileFact;
  if (!oneOf(VERDICTS, input.verdict)) {
    return err(invalid(ENTITY, 'verdict', `verdict must be one of ${VERDICTS.join(', ')}`));
  }
  const fields = {
    observationId: input.observationId ?? null,
    assistant: input.assistant,
    observedOn: observedOn.value,
    question: question.value,
    answerExcerpt: answer,
    topic: input.topic,
    profileFact: profileFact.value,
    verdict: input.verdict,
  };
  const fixText = cleanText(input.proposedFix ?? '');
  const target = input.fixTarget ?? null;
  if (input.verdict === 'accurate') {
    if (fixText !== '' || target !== null) {
      return err(invalid(ENTITY, 'proposedFix', 'an accurate answer needs no fix'));
    }
    return ok({ ...fields, proposedFix: null, fixTarget: null, status: 'no_action' });
  }
  if (fixText === '' || charLength(fixText) > MAX_FIX_CHARS) {
    return err(
      invalid(
        ENTITY,
        'proposedFix',
        `a wrong answer needs a proposed fix of 1–${String(MAX_FIX_CHARS)} characters`,
      ),
    );
  }
  if (!oneOf(FIX_TARGETS, target)) {
    return err(invalid(ENTITY, 'fixTarget', `fixTarget must be one of ${FIX_TARGETS.join(', ')}`));
  }
  return ok({ ...fields, proposedFix: fixText, fixTarget: target, status: 'open' });
}

/** open → fixed: a person corrected the source and says how. */
export function resolveFactCheck(
  check: Pick<GeoFactCheck, 'status'>,
  note: string,
): Result<string | null, AppError> {
  if (check.status !== 'open') {
    return err(
      conflict(`Cannot resolve a fact check that is ${check.status}`, { status: check.status }),
    );
  }
  const text = cleanText(note);
  if (charLength(text) > MAX_FACT_NOTE_CHARS) {
    return err(
      invalid(ENTITY, 'note', `note must be at most ${String(MAX_FACT_NOTE_CHARS)} characters`),
    );
  }
  return ok(text === '' ? null : text);
}
