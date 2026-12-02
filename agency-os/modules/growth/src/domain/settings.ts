import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { DEFAULT_HALF_LIFE_WEEKS, MAX_HALF_LIFE_WEEKS, MIN_HALF_LIFE_WEEKS } from './decay.js';
import { landingUrl, NO_LANDING_PAGES, type LandingPages } from './tracking-link.js';

/** A lesson with no fresh evidence for this many weeks turns stale (ADR 0041 default). */
export const DEFAULT_STALE_AFTER_WEEKS = 8;
export const MIN_STALE_AFTER_WEEKS = 2;
export const MAX_STALE_AFTER_WEEKS = 52;

/** A brand's growth settings; a brand that never saved any has the defaults. */
export interface GrowthSettings {
  readonly landingPages: LandingPages;
  readonly halfLifeWeeks: number;
  readonly staleAfterWeeks: number;
}

export const DEFAULT_SETTINGS: GrowthSettings = {
  landingPages: NO_LANDING_PAGES,
  halfLifeWeeks: DEFAULT_HALF_LIFE_WEEKS,
  staleAfterWeeks: DEFAULT_STALE_AFTER_WEEKS,
};

/** Settings as a person sends them: untrusted. Fields left out keep their value; null clears. */
export interface SettingsInput {
  readonly landingPages?:
    | {
        readonly default?: string | null | undefined;
        readonly line_add?: string | null | undefined;
        readonly booking_request?: string | null | undefined;
        readonly b2b_quote?: string | null | undefined;
      }
    | undefined;
  readonly halfLifeWeeks?: number | undefined;
  readonly staleAfterWeeks?: number | undefined;
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid growth settings: ${message}`, {
    details: { field },
  });
}

function wholeIn(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

/** Validates and merges a change into the current settings. */
export function applySettings(
  current: GrowthSettings,
  input: SettingsInput,
): Result<GrowthSettings, AppError> {
  const pages: Record<keyof LandingPages, string | null> = { ...current.landingPages };
  for (const key of ['default', 'line_add', 'booking_request', 'b2b_quote'] as const) {
    const value = input.landingPages?.[key];
    if (value === undefined) continue;
    if (value === null) {
      pages[key] = null;
      continue;
    }
    const url = landingUrl(value);
    if (url === undefined) return err(invalid(`landingPages.${key}`, 'an https landing page'));
    pages[key] = url;
  }
  const halfLifeWeeks = input.halfLifeWeeks ?? current.halfLifeWeeks;
  if (!wholeIn(halfLifeWeeks, MIN_HALF_LIFE_WEEKS, MAX_HALF_LIFE_WEEKS)) {
    return err(invalid('halfLifeWeeks', '1–52 weeks'));
  }
  const staleAfterWeeks = input.staleAfterWeeks ?? current.staleAfterWeeks;
  if (!wholeIn(staleAfterWeeks, MIN_STALE_AFTER_WEEKS, MAX_STALE_AFTER_WEEKS)) {
    return err(invalid('staleAfterWeeks', '2–52 weeks'));
  }
  return ok({ landingPages: pages, halfLifeWeeks, staleAfterWeeks });
}
