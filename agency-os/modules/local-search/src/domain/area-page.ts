import type { Audience, LeadConversion, ResolvedPlaybook } from '@agency-os/onboarding/contract';
import type { ActorRef, AreaPageId, BrandId } from './ids.js';
import { charLength, cleanLine } from './validation.js';

/**
 * Service-area pages (ADR 0050, ACTION_PLAN §8.6, §8.14): for each area in the brand's approved
 * profile (`serviceAreas`) that the brand research shows people search for, one page idea is sent
 * to the Content Engine (website blog post, status `idea`) with the research keywords behind it.
 * An area nobody searches for gets no page: a page per town without demand or local proof is a
 * doorway page, which Google demotes. A person writes, reviews and publishes the page there.
 */

export const MAX_AREAS_PER_RUN = 20;
export const MAX_AREA_KEYWORDS = 20;
export const MAX_AREA_CHARS = 200;
export const MAX_IDEA_TITLE_CHARS = 200;
export const MAX_IDEA_NOTES_CHARS = 2_000;

export interface AreaPage {
  readonly id: AreaPageId;
  readonly brandId: BrandId;
  readonly area: string;
  readonly areaKey: string;
  readonly keywords: readonly string[];
  readonly contentItemId: string;
  readonly createdBy: ActorRef;
  readonly createdAt: Date;
}

/** Administrative prefixes people add or drop ("จังหวัดลำปาง" is "ลำปาง"). Longest first. */
const AREA_PREFIXES = ['จังหวัด', 'อำเภอ', 'ตำบล', 'แขวง', 'เขต', 'จ.', 'อ.', 'ต.'] as const;

/** Lower case, no spaces, no administrative prefix: how an area is matched and deduplicated. */
export function areaKey(area: string): string {
  let key = cleanLine(area).toLocaleLowerCase('th').split(' ').join('');
  const prefix = AREA_PREFIXES.find((candidate) => key.startsWith(candidate));
  if (prefix !== undefined && key.length > prefix.length) key = key.slice(prefix.length);
  return key;
}

/** Research keywords that name the area, in the order given (the research's ranking), at most 20. */
export function keywordsForArea(area: string, queries: readonly string[]): string[] {
  const key = areaKey(area);
  if (key === '') return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const query of queries) {
    const normalised = query.toLocaleLowerCase('th').split(/\s+/u).join('');
    if (!normalised.includes(key) || seen.has(normalised)) continue;
    seen.add(normalised);
    out.push(cleanLine(query));
    if (out.length === MAX_AREA_KEYWORDS) break;
  }
  return out;
}

export interface AreaPageIdea {
  readonly area: string;
  readonly areaKey: string;
  readonly keywords: readonly string[];
  readonly title: string;
  readonly audience: Audience;
  readonly goal: LeadConversion;
  readonly notes: string;
}

export type AreaSkipReason = 'already_planned' | 'no_keyword' | 'over_limit';

export interface AreaPagePlan {
  readonly ideas: readonly AreaPageIdea[];
  readonly skipped: readonly { readonly area: string; readonly reason: AreaSkipReason }[];
}

const clip = (text: string, max: number): string =>
  charLength(text) <= max ? text : Array.from(text).slice(0, max).join('');

/** Local pages speak to consumers when the brand serves them, else to companies. */
function audienceAndGoal(
  playbook: Pick<ResolvedPlaybook, 'defaultConversion'>,
): { readonly audience: Audience; readonly goal: LeadConversion } | undefined {
  for (const audience of ['b2c', 'b2b'] as const) {
    const goal = playbook.defaultConversion[audience];
    if (goal !== undefined) return { audience, goal };
  }
  return undefined;
}

function ideaFor(
  area: string,
  keywords: readonly string[],
  playbook: Pick<ResolvedPlaybook, 'ctaWording'>,
  target: { readonly audience: Audience; readonly goal: LeadConversion },
): AreaPageIdea {
  const top = keywords[0] ?? area;
  const cta = playbook.ctaWording[target.goal];
  const notes = [
    `Service-area page for ${area} (Local Search, ADR 0050), from the brand research keywords: ${keywords.join(', ')}.`,
    'Write it for people in this area: local proof (work done nearby, travel coverage, local FAQs, how to find or reach the brand), never a copy of another area page with the town swapped (Google treats that as a doorway page).',
    'Only facts and claims from the approved Brand Profile.',
    ...(cta === undefined ? [] : [`Call to action: ${cta}`]),
  ].join('\n');
  return {
    area,
    areaKey: areaKey(area),
    keywords,
    title: clip(`${top} — หน้าบริการพื้นที่${area}`, MAX_IDEA_TITLE_CHARS),
    audience: target.audience,
    goal: target.goal,
    notes: clip(notes, MAX_IDEA_NOTES_CHARS),
  };
}

/**
 * The page ideas to send for the brand's service areas: each area once (by its key), skipped when
 * a page is already planned for it or no research keyword names it, at most
 * {@link MAX_AREAS_PER_RUN} per run (the rest are `over_limit` and wait for the next run).
 */
export function planAreaPages(input: {
  readonly serviceAreas: readonly string[];
  readonly keywordQueries: readonly string[];
  readonly plannedKeys: ReadonlySet<string>;
  readonly playbook: Pick<ResolvedPlaybook, 'defaultConversion' | 'ctaWording'>;
}): AreaPagePlan {
  const target = audienceAndGoal(input.playbook);
  const ideas: AreaPageIdea[] = [];
  const skipped: { area: string; reason: AreaSkipReason }[] = [];
  const seen = new Set<string>();
  for (const raw of input.serviceAreas) {
    const area = clip(cleanLine(raw), MAX_AREA_CHARS);
    const key = areaKey(area);
    if (key === '' || seen.has(key)) continue;
    seen.add(key);
    if (input.plannedKeys.has(key)) {
      skipped.push({ area, reason: 'already_planned' });
      continue;
    }
    const keywords = keywordsForArea(area, input.keywordQueries);
    if (keywords.length === 0 || target === undefined) {
      skipped.push({ area, reason: 'no_keyword' });
      continue;
    }
    if (ideas.length === MAX_AREAS_PER_RUN) {
      skipped.push({ area, reason: 'over_limit' });
      continue;
    }
    ideas.push(ideaFor(area, keywords, input.playbook, target));
  }
  return { ideas, skipped };
}
