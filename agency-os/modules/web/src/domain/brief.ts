import { checkHealthSegmentation, LEAD_GOALS, type LeadGoal } from '@agency-os/insight/contract';
import {
  appliesHealthGuard,
  conversionsFor,
  type ResolvedPlaybook,
} from '@agency-os/onboarding/contract';
import { err, ok, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import {
  addDays,
  AUDIENCES,
  boundedLine,
  conflict,
  httpsUrl,
  invalid,
  pickOne,
  type Actor,
  type Audience,
  type LaunchProjectId,
} from './common.js';

export { LEAD_GOALS, type LeadGoal };

export const MAX_GOALS = 3;
export const MAX_GOAL_CHARS = 200;
export const MAX_AUDIENCE_DESCRIPTION_CHARS = 300;
export const MAX_CONSTRAINTS = 10;
export const MAX_CONSTRAINT_CHARS = 300;

/** The windows of the analytics baseline (D14: KPIs are compared with it at 30 and 90 days). */
export const BASELINE_WINDOWS = [28, 90] as const;
export type BaselineDays = (typeof BASELINE_WINDOWS)[number];
/** A query counts as ranking on page one at an impression-weighted position of 10 or better. */
export const TOP_POSITION = 10;

/** One audience the brand targets and the conversion it is measured by (D14). */
export interface BriefAudience {
  readonly audience: Audience;
  readonly primaryConversion: LeadGoal;
  readonly description: string;
}

/** The KPIs ACTION_PLAN §8.15.11 compares at 30/90 days, as far as the warehouse holds them. */
export interface BaselineKpis {
  readonly sessions: number;
  readonly engagedSessions: number;
  /** GA4 key events: the LINE add, booking request and quote events the property marks as key. */
  readonly keyEvents: number;
  /** Key events per session, or null without sessions. */
  readonly keyEventRate: number | null;
  readonly searchClicks: number;
  readonly searchImpressions: number;
  readonly searchCtr: number | null;
  /** Search queries at an average position of 10 or better. */
  readonly queriesInTop10: number;
  readonly metaLeads: number;
}

export interface BaselineWindow {
  readonly days: BaselineDays;
  readonly from: string;
  readonly to: string;
  readonly kpis: BaselineKpis;
}

/** The deterministic analytics snapshot taken when a brief or a research scope is saved. */
export interface Baseline {
  readonly capturedAt: string;
  /** The last day both windows cover (yesterday in Bangkok when captured). */
  readonly through: string;
  /** Search Console's last synced day; days after it are not in the search numbers yet. */
  readonly searchConsoleSyncedThrough: string | null;
  readonly windows: readonly BaselineWindow[];
}

export interface LaunchBrief {
  readonly id: string;
  readonly tenantId: TenantId;
  readonly projectId: LaunchProjectId;
  readonly version: number;
  readonly goals: readonly string[];
  readonly audiences: readonly BriefAudience[];
  readonly currentSiteUrl: string | null;
  readonly constraints: readonly string[];
  readonly baseline: Baseline;
  readonly createdBy: Actor;
  readonly createdAt: Date;
}

/** A brief as the chat or a person writes it: untrusted. */
export interface LaunchBriefInput {
  readonly goals: readonly string[];
  readonly audiences: readonly {
    readonly audience: string;
    readonly primaryConversion: string;
    readonly description: string;
  }[];
  readonly currentSiteUrl?: string | null | undefined;
  readonly constraints?: readonly string[] | undefined;
}

export interface BriefFields {
  readonly goals: readonly string[];
  readonly audiences: readonly BriefAudience[];
  readonly currentSiteUrl: string | null;
  readonly constraints: readonly string[];
}

function lines(
  entity: string,
  values: readonly string[],
  field: string,
  limits: { readonly min: number; readonly max: number; readonly chars: number },
): Result<string[], AppError> {
  const kept: string[] = [];
  for (const value of values) {
    const line = boundedLine(value, limits.chars);
    if (line === undefined) {
      return err(invalid(entity, field, `each is 1–${String(limits.chars)} characters`));
    }
    if (!kept.includes(line)) kept.push(line);
  }
  if (kept.length < limits.min || kept.length > limits.max) {
    return err(invalid(entity, field, `${String(limits.min)}–${String(limits.max)} entries`));
  }
  return ok(kept);
}

/** The part of the brand's playbook a brief or a scope is checked against (ADR 0049). */
export type BriefPlaybook = Pick<ResolvedPlaybook, 'conversionsByAudience' | 'claimPacks'>;

/**
 * Checks a launch brief or a research scope (D14, ADR 0047, ADR 0049): 1–3 goals; one or two
 * audiences, each once, with a primary conversion the brand's playbook allows for it (the legacy
 * playbook: B2C line_add or booking_request, B2B b2b_quote); an https site or none; up to 10
 * constraints. With the health_wellness claim pack, goals and audience descriptions never segment
 * by health condition. `entity` names what is checked in the error message.
 */
export function validateBriefFields(
  input: LaunchBriefInput,
  entity: string,
  playbook: BriefPlaybook,
): Result<BriefFields, AppError> {
  const goals = lines(entity, input.goals, 'goals', {
    min: 1,
    max: MAX_GOALS,
    chars: MAX_GOAL_CHARS,
  });
  if (!goals.ok) return goals;
  if (input.audiences.length < 1 || input.audiences.length > AUDIENCES.length) {
    return err(invalid(entity, 'audiences', `1–${String(AUDIENCES.length)} audiences`));
  }
  const audiences: BriefAudience[] = [];
  for (const raw of input.audiences) {
    const audience = pickOne(AUDIENCES, raw.audience);
    if (audience === undefined) return err(invalid(entity, 'audiences', 'b2c or b2b'));
    if (audiences.some((known) => known.audience === audience)) {
      return err(invalid(entity, 'audiences', 'each audience once'));
    }
    const allowed = conversionsFor(playbook, audience);
    // Unknown values and conversions the playbook does not allow for the audience alike.
    const goal = allowed.find((conversion) => conversion === raw.primaryConversion);
    if (goal === undefined) {
      return err(
        conflict(
          allowed.length === 0
            ? `The brand's business model serves no ${audience} audience`
            : `A ${audience} audience converts by ${allowed.join(' or ')}`,
          { reason: 'conversion_audience_mismatch', audience, allowed: [...allowed] },
        ),
      );
    }
    const description = boundedLine(raw.description, MAX_AUDIENCE_DESCRIPTION_CHARS);
    if (description === undefined) {
      return err(
        invalid(
          entity,
          'audiences',
          `a description is 1–${String(MAX_AUDIENCE_DESCRIPTION_CHARS)} characters`,
        ),
      );
    }
    audiences.push({ audience, primaryConversion: goal, description });
  }
  let currentSiteUrl: string | null = null;
  if (input.currentSiteUrl !== undefined && input.currentSiteUrl !== null) {
    const url = httpsUrl(input.currentSiteUrl);
    if (url === undefined) return err(invalid(entity, 'currentSiteUrl', 'an https URL'));
    currentSiteUrl = url;
  }
  const constraints = lines(entity, input.constraints ?? [], 'constraints', {
    min: 0,
    max: MAX_CONSTRAINTS,
    chars: MAX_CONSTRAINT_CHARS,
  });
  if (!constraints.ok) return constraints;
  if (!appliesHealthGuard(playbook)) {
    return ok({ goals: goals.value, audiences, currentSiteUrl, constraints: constraints.value });
  }
  const health = checkHealthSegmentation({
    ...Object.fromEntries(goals.value.map((goal, index) => [`goals.${String(index)}`, goal])),
    ...Object.fromEntries(
      audiences.map((audience) => [`audiences.${audience.audience}`, audience.description]),
    ),
  });
  if (health !== undefined) return err(health);
  return ok({ goals: goals.value, audiences, currentSiteUrl, constraints: constraints.value });
}

/** Checks a launch brief (see `validateBriefFields`). */
export function validateBrief(
  input: LaunchBriefInput,
  playbook: BriefPlaybook,
): Result<BriefFields, AppError> {
  return validateBriefFields(input, 'launch brief', playbook);
}

/** The raw totals of one window, summed by the analytics module. */
export interface WindowTotals {
  readonly sessions: number;
  readonly engagedSessions: number;
  readonly keyEvents: number;
  readonly searchClicks: number;
  readonly searchImpressions: number;
  readonly metaLeads: number;
  /** Impression-weighted average position per query over the window. */
  readonly queryPositions: readonly { readonly query: string; readonly position: number }[];
}

const rate = (part: number, whole: number): number | null =>
  whole > 0 ? Math.round((part / whole) * 10_000) / 10_000 : null;

/** The date range of a baseline window ending on `through`, inclusive. */
export function baselineRange(
  days: BaselineDays,
  through: string,
): { readonly from: string; readonly to: string } {
  return { from: addDays(through, 1 - days), to: through };
}

/** One window's KPIs: sums as given, rates to four decimals, page-one queries counted. */
export function baselineWindow(
  days: BaselineDays,
  through: string,
  totals: WindowTotals,
): BaselineWindow {
  const range = baselineRange(days, through);
  return {
    days,
    ...range,
    kpis: {
      sessions: totals.sessions,
      engagedSessions: totals.engagedSessions,
      keyEvents: totals.keyEvents,
      keyEventRate: rate(totals.keyEvents, totals.sessions),
      searchClicks: totals.searchClicks,
      searchImpressions: totals.searchImpressions,
      searchCtr: rate(totals.searchClicks, totals.searchImpressions),
      queriesInTop10: new Set(
        totals.queryPositions
          .filter((row) => row.position > 0 && row.position <= TOP_POSITION)
          .map((row) => row.query),
      ).size,
      metaLeads: totals.metaLeads,
    },
  };
}
