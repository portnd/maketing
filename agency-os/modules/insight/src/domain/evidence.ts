import { redactPersonalData } from '@agency-os/brand-brain/contract';
import { err, ok, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import {
  addDays,
  charLength,
  citedUrl,
  cleanLine,
  conflict,
  invalid,
  parseDate,
  pickOne,
  type Actor,
  type BrandId,
  type EvidenceId,
} from './common.js';

/**
 * How evidence was obtained (ACTION_PLAN §8.15.4): the brand's own data, a person's notes, an
 * official API, or the chat reading one public page. `vendor` (licensed listening) joins when D15
 * is decided (ADR 0035 §1).
 */
export const EVIDENCE_METHODS = ['first_party', 'manual', 'api', 'chat_web'] as const;
export type EvidenceMethod = (typeof EVIDENCE_METHODS)[number];

/** The closed list of approved sources (D13, ADR 0035 §1), in the plan's order. */
export const EVIDENCE_SOURCE_TYPES = [
  'search_console',
  'ga4',
  'meta_ads',
  'booking',
  'b2b_icp',
  'brand_conversations',
  'brand_reviews',
  'client_interview',
  'keyword_planner',
  'google_trends',
  'serp',
  'competitor_site',
  'pagespeed',
  'google_places',
  'youtube',
  'tiktok_creative_center',
  'instagram_public',
  'facebook_public',
  'meta_ad_library',
  'pantip',
  'public_community',
  'ai_search',
] as const;
export type EvidenceSourceType = (typeof EVIDENCE_SOURCE_TYPES)[number];

/**
 * The methods each source allows (mirrored by a database CHECK). Pantip, Meta Ad Library and the
 * other public pages are read by the chat one page at a time; there is no collector for them.
 */
export const SOURCE_METHODS: Readonly<Record<EvidenceSourceType, readonly EvidenceMethod[]>> = {
  search_console: ['first_party'],
  ga4: ['first_party'],
  meta_ads: ['first_party'],
  booking: ['first_party'],
  b2b_icp: ['first_party'],
  brand_conversations: ['first_party'],
  brand_reviews: ['first_party', 'chat_web'],
  client_interview: ['manual'],
  // `manual` only through a person's approved export (ADR 0045), never recorded directly.
  keyword_planner: ['api', 'manual'],
  google_trends: ['api', 'chat_web'],
  serp: ['chat_web'],
  competitor_site: ['chat_web'],
  pagespeed: ['api'],
  google_places: ['api', 'chat_web'],
  youtube: ['api', 'chat_web'],
  tiktok_creative_center: ['chat_web'],
  instagram_public: ['api', 'chat_web'],
  facebook_public: ['chat_web'],
  meta_ad_library: ['chat_web'],
  pantip: ['chat_web'],
  public_community: ['chat_web'],
  ai_search: ['api', 'chat_web'],
};

/** Methods whose evidence names a dataset of ours rather than citing a public page. */
export const DATASET_METHODS: readonly EvidenceMethod[] = ['first_party', 'manual'];

/** About two sentences in our own words (§8.15.4): never a copied post. */
export const MAX_EXCERPT_CHARS = 500;
export const MAX_DATASET_CHARS = 200;
export const MAX_METRIC_LABEL_CHARS = 100;
export const MAX_METRIC_ABS = 1e15;
/** Research older than a year says little about today's customers. */
export const MAX_EVIDENCE_AGE_DAYS = 365;

export interface EvidenceMetric {
  readonly label: string;
  readonly value: number;
}

export interface Evidence {
  readonly id: EvidenceId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly sourceType: EvidenceSourceType;
  readonly method: EvidenceMethod;
  readonly sourceUrl: string | null;
  readonly dataset: string | null;
  /** Redacted, one line, at most {@link MAX_EXCERPT_CHARS} characters. */
  readonly excerpt: string;
  /** Identifiers redaction removed (a count, never the items). */
  readonly redactedItems: number;
  readonly metric: EvidenceMetric | null;
  readonly observedOn: string;
  readonly recordedBy: Actor;
  readonly createdAt: Date;
}

/** Evidence as the chat or a person sends it: untrusted. */
export interface EvidenceInput {
  readonly sourceType: string;
  readonly method: string;
  readonly sourceUrl?: string | undefined;
  readonly dataset?: string | undefined;
  readonly excerpt: string;
  readonly metric?: { readonly label: string; readonly value: number } | undefined;
  readonly observedOn: string;
}

export interface EvidenceContext {
  readonly id: EvidenceId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly recordedBy: Actor;
  readonly today: string;
  readonly now: Date;
  /** True only when a person approves a Keyword Planner export (ADR 0045). */
  readonly viaPlannerExport?: boolean;
}

const entity = 'evidence';

/** Links that point at a person rather than a page about the business. */
const PROFILE_LINK_MARKERS = [
  'facebook.com/',
  'fb.com/',
  'instagram.com/',
  'tiktok.com/@',
  'line.me/',
  'pantip.com/profile',
  'twitter.com/',
  'x.com/',
  'linkedin.com/in/',
] as const;
/** Cited sources that are a person's profile page, not a public page about the market. */
const PROFILE_SOURCE_MARKERS = [
  'pantip.com/profile',
  'facebook.com/profile.php',
  'linkedin.com/in/',
] as const;
const HANDLE = /(?:^|[^\p{L}\p{N}._])@[A-Za-z0-9._]{2,}/u;

/**
 * Why text still looks personal after redaction, or undefined. Redaction removes structured
 * identifiers (emails, phones, ID and card numbers, LINE IDs); this catches what it leaves that we
 * can still recognise: social handles and links to someone's profile. Names cannot be recognised
 * by rule (Thai has no word breaks), which is why excerpts are written in our own words.
 */
export function residualPersonalMarker(text: string): 'social_handle' | 'profile_link' | undefined {
  if (HANDLE.exec(text) !== null) return 'social_handle';
  const lower = text.toLowerCase();
  return PROFILE_LINK_MARKERS.some((marker) => lower.includes(marker)) ? 'profile_link' : undefined;
}

function personal(field: string, marker: string): AppError {
  return conflict('Evidence must not hold personal data', {
    reason: 'personal_data_in_evidence',
    field,
    marker,
  });
}

function optionalLine(
  value: string | undefined,
  field: string,
  max: number,
): Result<string | null, AppError> {
  const line = cleanLine(value ?? '');
  if (line === '') return ok(null);
  if (charLength(line) > max) {
    return err(invalid(entity, field, `${field} is at most ${String(max)} characters`));
  }
  return ok(line);
}

function cite(
  input: EvidenceInput,
  method: EvidenceMethod,
): Result<{ readonly sourceUrl: string | null; readonly dataset: string | null }, AppError> {
  const dataset = optionalLine(input.dataset, 'dataset', MAX_DATASET_CHARS);
  if (!dataset.ok) return dataset;
  let sourceUrl: string | null = null;
  if (input.sourceUrl !== undefined && input.sourceUrl.trim() !== '') {
    const url = citedUrl(input.sourceUrl);
    if (url === undefined) return err(invalid(entity, 'sourceUrl', 'an https URL'));
    const lower = url.toLowerCase();
    const marker = PROFILE_SOURCE_MARKERS.find((candidate) => lower.includes(candidate));
    if (marker !== undefined) return err(personal('sourceUrl', 'profile_link'));
    sourceUrl = url;
  }
  if (DATASET_METHODS.includes(method)) {
    if (dataset.value === null) {
      return err(invalid(entity, 'dataset', 'first-party and manual evidence name their dataset'));
    }
  } else if (sourceUrl === null) {
    return err(invalid(entity, 'sourceUrl', 'public sources are cited with an https URL'));
  }
  return ok({ sourceUrl, dataset: dataset.value });
}

function metricOf(input: EvidenceInput): Result<EvidenceMetric | null, AppError> {
  if (input.metric === undefined) return ok(null);
  const label = cleanLine(input.metric.label);
  if (label === '' || charLength(label) > MAX_METRIC_LABEL_CHARS) {
    return err(invalid(entity, 'metric.label', `1–${String(MAX_METRIC_LABEL_CHARS)} characters`));
  }
  const value = input.metric.value;
  if (!Number.isFinite(value) || Math.abs(value) > MAX_METRIC_ABS) {
    return err(invalid(entity, 'metric.value', 'a finite number'));
  }
  return ok({ label, value });
}

/**
 * A validated, de-identified evidence row ready to store. The source must be on the closed list
 * with one of its methods; public sources cite an https URL and first-party ones a dataset; the
 * excerpt is redacted, and refused when it still looks personal (`personal_data_in_evidence`).
 */
export function prepareEvidence(
  input: EvidenceInput,
  context: EvidenceContext,
): Result<Evidence, AppError> {
  const sourceType = pickOne(EVIDENCE_SOURCE_TYPES, input.sourceType);
  if (sourceType === undefined) {
    return err(invalid(entity, 'sourceType', 'not an approved research source (D13)'));
  }
  const method = pickOne(EVIDENCE_METHODS, input.method);
  if (method === undefined) return err(invalid(entity, 'method', 'unknown method'));
  if (!SOURCE_METHODS[sourceType].includes(method)) {
    return err(
      conflict('This source may not be obtained this way', {
        reason: 'method_not_allowed_for_source',
        sourceType,
        method,
        allowed: [...SOURCE_METHODS[sourceType]],
      }),
    );
  }
  if (
    sourceType === 'keyword_planner' &&
    method === 'manual' &&
    context.viaPlannerExport !== true
  ) {
    return err(
      conflict('Keyword Planner volumes a person exported are recorded by approving the export', {
        reason: 'planner_export_required',
      }),
    );
  }
  const citation = cite(input, method);
  if (!citation.ok) return citation;

  const line = cleanLine(input.excerpt);
  if (line === '') return err(invalid(entity, 'excerpt', 'excerpt is empty'));
  if (charLength(line) > MAX_EXCERPT_CHARS) {
    return err(
      invalid(entity, 'excerpt', `at most ${String(MAX_EXCERPT_CHARS)} characters, in our words`),
    );
  }
  const redaction = redactPersonalData(line);
  const marker = residualPersonalMarker(redaction.text);
  if (marker !== undefined) return err(personal('excerpt', marker));
  const redactedItems = Object.values(redaction.counts).reduce((sum, count) => sum + count, 0);
  // A placeholder is longer than some identifiers: cap again (a cut placeholder leaks nothing).
  const excerpt = Array.from(redaction.text).slice(0, MAX_EXCERPT_CHARS).join('').trimEnd();

  const metric = metricOf(input);
  if (!metric.ok) return metric;
  const observedOn = parseDate(input.observedOn);
  if (observedOn === undefined) return err(invalid(entity, 'observedOn', 'a date YYYY-MM-DD'));
  if (observedOn > context.today) return err(invalid(entity, 'observedOn', 'in the future'));
  if (observedOn < addDays(context.today, -MAX_EVIDENCE_AGE_DAYS)) {
    return err(invalid(entity, 'observedOn', `older than ${String(MAX_EVIDENCE_AGE_DAYS)} days`));
  }
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    brandId: context.brandId,
    sourceType,
    method,
    sourceUrl: citation.value.sourceUrl,
    dataset: citation.value.dataset,
    excerpt,
    redactedItems,
    metric: metric.value,
    observedOn,
    recordedBy: context.recordedBy,
    createdAt: context.now,
  });
}
