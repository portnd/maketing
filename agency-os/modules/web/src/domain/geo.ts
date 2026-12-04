import { residualPersonalMarker } from '@agency-os/insight/contract';
import { err, ok, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import {
  addDays,
  boundedLine,
  cleanLine,
  conflict,
  daysBetween,
  firstNonZero,
  httpsUrl,
  invalid,
  isOnHost,
  LANGUAGES,
  parseDate,
  phraseKey,
  pickOne,
  type Actor,
  type GeoObservationId,
  type GeoQuestionId,
  type Language,
  type ResearchProgramId,
} from './common.js';

/**
 * The AI assistants a GEO baseline asks (ACTION_PLAN §8.15.4 row 13). The chat asks each one
 * through its normal public interface and records what it answered; nothing queries them
 * automatically.
 */
export const GEO_ASSISTANTS = [
  'chatgpt',
  'gemini',
  'perplexity',
  'google_ai_overviews',
  'copilot',
  'claude',
] as const;
export type GeoAssistant = (typeof GEO_ASSISTANTS)[number];

export const MAX_GEO_QUESTIONS = 50;
export const MAX_QUESTION_CHARS = 300;
export const MAX_CITED_URLS = 10;
export const MAX_COMPETITORS_MENTIONED = 20;
export const MAX_COMPETITOR_MENTION_CHARS = 120;
export const MAX_GEO_SUMMARY_CHARS = 300;
export const MAX_POSITION = 50;
/** How far back an observation may be dated. */
export const MAX_OBSERVATION_AGE_DAYS = 90;
/** The baseline is compared with the same questions after 30 and 90 days (D14). */
export const GEO_COMPARISON_DAYS = [30, 90] as const;
/** Competitors listed in a summary at most. */
export const TOP_COMPETITORS = 10;

export interface GeoQuestion {
  readonly id: GeoQuestionId;
  readonly tenantId: TenantId;
  readonly programId: ResearchProgramId;
  readonly question: string;
  readonly questionKey: string;
  readonly language: Language;
  readonly recordedBy: Actor;
  readonly createdAt: Date;
}

export interface GeoObservation {
  readonly id: GeoObservationId;
  readonly tenantId: TenantId;
  readonly programId: ResearchProgramId;
  readonly questionId: GeoQuestionId;
  readonly assistant: GeoAssistant;
  readonly observedOn: string;
  readonly brandMentioned: boolean;
  /** Where the brand appears among the businesses the answer names (1 = first). */
  readonly position: number | null;
  readonly citedUrls: readonly string[];
  readonly competitorsMentioned: readonly string[];
  readonly summary: string | null;
  readonly recordedBy: Actor;
  readonly createdAt: Date;
}

export interface GeoObservationInput {
  readonly assistant: string;
  readonly observedOn: string;
  readonly brandMentioned: boolean;
  readonly position?: number | null | undefined;
  readonly citedUrls?: readonly string[] | undefined;
  readonly competitorsMentioned?: readonly string[] | undefined;
  readonly summary?: string | null | undefined;
}

interface Context<I> {
  readonly id: I;
  readonly tenantId: TenantId;
  readonly programId: ResearchProgramId;
  readonly recordedBy: Actor;
  readonly now: Date;
}

/** Checks a question: 1–300 characters, Thai or English; its key finds the same question again. */
export function prepareGeoQuestion(
  input: { readonly question: string; readonly language: string },
  context: Context<GeoQuestionId>,
): Result<GeoQuestion, AppError> {
  const entity = 'GEO question';
  const question = boundedLine(input.question, MAX_QUESTION_CHARS);
  if (question === undefined) {
    return err(invalid(entity, 'question', `1–${String(MAX_QUESTION_CHARS)} characters`));
  }
  const language = pickOne(LANGUAGES, input.language);
  if (language === undefined) return err(invalid(entity, 'language', 'th or en'));
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    programId: context.programId,
    question,
    questionKey: phraseKey(question),
    language,
    recordedBy: context.recordedBy,
    createdAt: context.now,
  });
}

/**
 * Checks an observation of a public answer: a listed assistant, a day in the last 90, a position
 * exactly when the brand is mentioned, up to 10 cited https pages and 20 competitor names, and a
 * summary in our words that never points at a person.
 */
export function prepareGeoObservation(
  input: GeoObservationInput,
  question: GeoQuestion,
  context: Context<GeoObservationId> & { readonly today: string },
): Result<GeoObservation, AppError> {
  const entity = 'GEO observation';
  const assistant = pickOne(GEO_ASSISTANTS, input.assistant);
  if (assistant === undefined) return err(invalid(entity, 'assistant', 'unknown assistant'));
  const observedOn = parseDate(input.observedOn);
  if (
    observedOn === undefined ||
    observedOn > context.today ||
    observedOn < addDays(context.today, -MAX_OBSERVATION_AGE_DAYS)
  ) {
    return err(
      invalid(entity, 'observedOn', `a date in the last ${String(MAX_OBSERVATION_AGE_DAYS)} days`),
    );
  }
  const position = input.position ?? null;
  if (input.brandMentioned !== (position !== null)) {
    return err(invalid(entity, 'position', 'a position exactly when the brand is mentioned'));
  }
  if (
    position !== null &&
    (!Number.isInteger(position) || position < 1 || position > MAX_POSITION)
  ) {
    return err(invalid(entity, 'position', `1–${String(MAX_POSITION)}`));
  }
  const citedUrls: string[] = [];
  for (const raw of input.citedUrls ?? []) {
    const url = httpsUrl(raw);
    if (url === undefined) return err(invalid(entity, 'citedUrls', 'https URLs'));
    if (!citedUrls.includes(url)) citedUrls.push(url);
  }
  if (citedUrls.length > MAX_CITED_URLS) {
    return err(invalid(entity, 'citedUrls', `at most ${String(MAX_CITED_URLS)}`));
  }
  const competitors: string[] = [];
  for (const raw of input.competitorsMentioned ?? []) {
    const name = boundedLine(raw, MAX_COMPETITOR_MENTION_CHARS);
    if (name === undefined) {
      return err(
        invalid(
          entity,
          'competitorsMentioned',
          `names of 1–${String(MAX_COMPETITOR_MENTION_CHARS)} characters`,
        ),
      );
    }
    if (!competitors.some((known) => phraseKey(known) === phraseKey(name))) competitors.push(name);
  }
  if (competitors.length > MAX_COMPETITORS_MENTIONED) {
    return err(
      invalid(entity, 'competitorsMentioned', `at most ${String(MAX_COMPETITORS_MENTIONED)}`),
    );
  }
  let summary: string | null = null;
  if (input.summary !== undefined && input.summary !== null && cleanLine(input.summary) !== '') {
    const line = boundedLine(input.summary, MAX_GEO_SUMMARY_CHARS);
    if (line === undefined) {
      return err(invalid(entity, 'summary', `at most ${String(MAX_GEO_SUMMARY_CHARS)} characters`));
    }
    const marker = residualPersonalMarker(line);
    if (marker !== undefined) {
      return err(
        conflict('A GEO summary must not point at a person', {
          reason: 'personal_data_in_summary',
          marker,
        }),
      );
    }
    summary = line;
  }
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    programId: context.programId,
    questionId: question.id,
    assistant,
    observedOn,
    brandMentioned: input.brandMentioned,
    position,
    citedUrls,
    competitorsMentioned: competitors,
    summary,
    recordedBy: context.recordedBy,
    createdAt: context.now,
  });
}

export interface AssistantSummary {
  readonly assistant: GeoAssistant;
  /** Questions with an answer recorded from this assistant. */
  readonly answered: number;
  readonly mentions: number;
  readonly mentionRate: number | null;
  readonly averagePosition: number | null;
  /** Answers citing a page on the brand's own site. */
  readonly citations: number;
}

/** The deterministic share-of-voice summary of the newest answer per question and assistant. */
export interface GeoSummary {
  readonly questions: number;
  readonly answeredQuestions: number;
  readonly assistantsCovered: number;
  readonly answers: number;
  readonly brandMentions: number;
  readonly mentionRate: number | null;
  readonly averagePosition: number | null;
  readonly brandCitations: number;
  readonly competitorMentions: readonly { readonly name: string; readonly mentions: number }[];
  /** Brand mentions ÷ (brand mentions + competitor mentions), or null with no mentions at all. */
  readonly shareOfVoice: number | null;
  readonly latestObservedOn: string | null;
  readonly byAssistant: readonly AssistantSummary[];
}

const ratio = (part: number, whole: number): number | null =>
  whole > 0 ? Math.round((part / whole) * 10_000) / 10_000 : null;

const average = (values: readonly number[]): number | null =>
  values.length === 0
    ? null
    : Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;

/** The newest observation of each question and assistant. */
export function latestAnswers(observations: readonly GeoObservation[]): GeoObservation[] {
  const latest = new Map<string, GeoObservation>();
  for (const observation of observations) {
    const key = `${observation.questionId}|${observation.assistant}`;
    const known = latest.get(key);
    if (known === undefined || observation.observedOn > known.observedOn) {
      latest.set(key, observation);
    }
  }
  return [...latest.values()];
}

/**
 * Summarises the newest answer per question and assistant: mention rate, average position,
 * citations of the brand's site (by its host), the competitors named most, and share of voice.
 */
export function geoSummary(
  questions: readonly GeoQuestion[],
  observations: readonly GeoObservation[],
  brandHost: string | null,
): GeoSummary {
  const known = new Set(questions.map((question) => question.id));
  const answers = latestAnswers(observations.filter((row) => known.has(row.questionId)));
  const cites = (answer: GeoObservation) =>
    brandHost !== null && answer.citedUrls.some((url) => isOnHost(url, brandHost));
  const byAssistant = GEO_ASSISTANTS.flatMap((assistant): AssistantSummary[] => {
    const own = answers.filter((answer) => answer.assistant === assistant);
    if (own.length === 0) return [];
    const mentioned = own.filter((answer) => answer.brandMentioned);
    return [
      {
        assistant,
        answered: own.length,
        mentions: mentioned.length,
        mentionRate: ratio(mentioned.length, own.length),
        averagePosition: average(mentioned.flatMap((answer) => answer.position ?? [])),
        citations: own.filter(cites).length,
      },
    ];
  });
  const counts = new Map<string, { name: string; mentions: number }>();
  for (const answer of answers) {
    for (const name of answer.competitorsMentioned) {
      const key = phraseKey(name);
      const entry = counts.get(key) ?? { name, mentions: 0 };
      counts.set(key, { ...entry, mentions: entry.mentions + 1 });
    }
  }
  const competitorMentions = [...counts.values()].sort((a, b) =>
    firstNonZero(b.mentions - a.mentions, a.name.localeCompare(b.name)),
  );
  const mentioned = answers.filter((answer) => answer.brandMentioned);
  const competitorTotal = competitorMentions.reduce((sum, row) => sum + row.mentions, 0);
  return {
    questions: questions.length,
    answeredQuestions: new Set(answers.map((answer) => answer.questionId)).size,
    assistantsCovered: byAssistant.length,
    answers: answers.length,
    brandMentions: mentioned.length,
    mentionRate: ratio(mentioned.length, answers.length),
    averagePosition: average(mentioned.flatMap((answer) => answer.position ?? [])),
    brandCitations: answers.filter(cites).length,
    competitorMentions: competitorMentions.slice(0, TOP_COMPETITORS),
    shareOfVoice: ratio(mentioned.length, mentioned.length + competitorTotal),
    latestObservedOn: answers.reduce<string | null>(
      (latest, answer) =>
        latest === null || answer.observedOn > latest ? answer.observedOn : latest,
      null,
    ),
    byAssistant,
  };
}

export interface GeoBaseline {
  readonly id: string;
  readonly capturedOn: string;
  readonly summary: GeoSummary;
  readonly recordedBy: Actor;
  readonly createdAt: Date;
}

export interface GeoComparison {
  readonly baselineCapturedOn: string;
  readonly daysSinceBaseline: number;
  /** Which comparison points (30, 90 days) have been reached. */
  readonly due: readonly number[];
  readonly mentionRateDelta: number | null;
  readonly shareOfVoiceDelta: number | null;
  readonly byAssistant: readonly {
    readonly assistant: GeoAssistant;
    readonly mentionRateDelta: number | null;
  }[];
}

const delta = (now: number | null, then: number | null): number | null =>
  now === null || then === null ? null : Math.round((now - then) * 10_000) / 10_000;

/** The current summary against the stored baseline: changes in mention rate and share of voice. */
export function compareGeo(
  baseline: Pick<GeoBaseline, 'capturedOn' | 'summary'>,
  current: GeoSummary,
  today: string,
): GeoComparison {
  const days = daysBetween(baseline.capturedOn, today);
  return {
    baselineCapturedOn: baseline.capturedOn,
    daysSinceBaseline: days,
    due: GEO_COMPARISON_DAYS.filter((point) => days >= point),
    mentionRateDelta: delta(current.mentionRate, baseline.summary.mentionRate),
    shareOfVoiceDelta: delta(current.shareOfVoice, baseline.summary.shareOfVoice),
    byAssistant: current.byAssistant.map((row) => ({
      assistant: row.assistant,
      mentionRateDelta: delta(
        row.mentionRate,
        baseline.summary.byAssistant.find((then) => then.assistant === row.assistant)
          ?.mentionRate ?? null,
      ),
    })),
  };
}
