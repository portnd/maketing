import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { SIZE_BANDS, type SizeBand } from './icp.js';
import type { AccountId, BrandId } from './ids.js';
import { invalid, oneOf, optionalHttpsUrl, optionalText, requiredText } from './validation.js';

/**
 * Accounts: organisations a brand sells to. Each records where it came from (ACTION_PLAN §3.3
 * and §8.7: the source of B2B data must be recorded, and platforms whose terms forbid scraping
 * are never a source).
 */

export const ACCOUNT_STATUSES = [
  'prospect',
  'researching',
  'engaged',
  'customer',
  'disqualified',
] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/**
 * Where a record came from. `linkedin_manual` means a person looked it up on LinkedIn and
 * typed it in; nothing is scraped (LinkedIn's terms forbid it). `public_website` is the
 * organisation's own published pages.
 */
export const DATA_SOURCES = [
  'referral',
  'inbound',
  'event',
  'public_website',
  'linkedin_manual',
  'other',
] as const;
export type DataSource = (typeof DATA_SOURCES)[number];

export const MAX_ACCOUNT_NAME_CHARS = 200;
export const MAX_LABEL_CHARS = 100;
export const MAX_FIT_REASON_CHARS = 1_000;
export const MAX_SOURCE_NOTE_CHARS = 500;

export interface Account {
  readonly id: AccountId;
  readonly brandId: BrandId;
  readonly name: string;
  readonly website: string | null;
  readonly industry: string | null;
  readonly sizeBand: SizeBand | null;
  readonly region: string | null;
  readonly fitScore: number | null;
  readonly fitReason: string | null;
  readonly status: AccountStatus;
  readonly source: DataSource;
  readonly sourceNote: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface NewAccountInput {
  readonly name: string;
  readonly website?: string | undefined;
  readonly industry?: string | undefined;
  readonly sizeBand?: string | undefined;
  readonly region?: string | undefined;
  readonly fitScore?: number | undefined;
  readonly fitReason?: string | undefined;
  readonly source: string;
  readonly sourceNote?: string | undefined;
}

export type ValidAccount = Omit<Account, 'id' | 'brandId' | 'status' | 'createdAt' | 'updatedAt'>;

/** A record's source: from the closed list; `other` must say what it was. */
export function validateSource(
  entity: string,
  source: string,
  note: string | null | undefined,
): Result<{ readonly source: DataSource; readonly sourceNote: string | null }, AppError> {
  if (!oneOf(DATA_SOURCES, source)) {
    return err(invalid(entity, 'source', 'source must be one of the listed sources'));
  }
  const sourceNote = optionalText(entity, 'sourceNote', note, MAX_SOURCE_NOTE_CHARS);
  if (!sourceNote.ok) return sourceNote;
  if (source === 'other' && sourceNote.value === null) {
    return err(
      invalid(entity, 'sourceNote', 'a source of "other" needs a note saying what it was'),
    );
  }
  return ok({ source, sourceNote: sourceNote.value });
}

/** The fit score and its reason come together: a number nobody can explain is not a score. */
function validateFit(
  score: number | null | undefined,
  reason: string | null | undefined,
): Result<{ readonly fitScore: number | null; readonly fitReason: string | null }, AppError> {
  const fitReason = optionalText('account', 'fitReason', reason, MAX_FIT_REASON_CHARS);
  if (!fitReason.ok) return fitReason;
  if (score === null || score === undefined) {
    return fitReason.value === null
      ? ok({ fitScore: null, fitReason: null })
      : err(invalid('account', 'fitScore', 'a fit reason needs a fit score'));
  }
  if (!Number.isInteger(score) || score < 0 || score > 100) {
    return err(invalid('account', 'fitScore', 'fit score must be a whole number from 0 to 100'));
  }
  if (fitReason.value === null) {
    return err(invalid('account', 'fitReason', 'a fit score needs a reason'));
  }
  return ok({ fitScore: score, fitReason: fitReason.value });
}

function sizeBand(value: string | null | undefined): Result<SizeBand | null, AppError> {
  if (value === undefined || value === null || value === '') return ok(null);
  return oneOf(SIZE_BANDS, value)
    ? ok(value)
    : err(invalid('account', 'sizeBand', 'unknown company size band'));
}

export function validateNewAccount(input: NewAccountInput): Result<ValidAccount, AppError> {
  const name = requiredText('account', 'name', input.name, MAX_ACCOUNT_NAME_CHARS);
  if (!name.ok) return name;
  const website = optionalHttpsUrl('account', 'website', input.website);
  if (!website.ok) return website;
  const industry = optionalText('account', 'industry', input.industry, MAX_LABEL_CHARS);
  if (!industry.ok) return industry;
  const band = sizeBand(input.sizeBand);
  if (!band.ok) return band;
  const region = optionalText('account', 'region', input.region, MAX_LABEL_CHARS);
  if (!region.ok) return region;
  const fit = validateFit(input.fitScore, input.fitReason);
  if (!fit.ok) return fit;
  const source = validateSource('account', input.source, input.sourceNote);
  if (!source.ok) return source;
  return ok({
    name: name.value,
    website: website.value,
    industry: industry.value,
    sizeBand: band.value,
    region: region.value,
    ...fit.value,
    ...source.value,
  });
}

/** Changes to an account; a field left out stays, null clears an optional one. */
export interface AccountChangesInput {
  readonly name?: string | undefined;
  readonly website?: string | null | undefined;
  readonly industry?: string | null | undefined;
  readonly sizeBand?: string | null | undefined;
  readonly region?: string | null | undefined;
  /** Score and reason change together; send both, or null for both to clear. */
  readonly fit?: { readonly score: number | null; readonly reason: string | null } | undefined;
  readonly status?: string | undefined;
}

export type AccountChanges = Partial<
  Pick<
    Account,
    'name' | 'website' | 'industry' | 'sizeBand' | 'region' | 'fitScore' | 'fitReason' | 'status'
  >
>;

export function validateAccountChanges(
  input: AccountChangesInput,
): Result<AccountChanges, AppError> {
  const changes: { -readonly [K in keyof AccountChanges]: AccountChanges[K] } = {};
  if (input.name !== undefined) {
    const name = requiredText('account', 'name', input.name, MAX_ACCOUNT_NAME_CHARS);
    if (!name.ok) return name;
    changes.name = name.value;
  }
  if (input.website !== undefined) {
    const website = optionalHttpsUrl('account', 'website', input.website);
    if (!website.ok) return website;
    changes.website = website.value;
  }
  if (input.industry !== undefined) {
    const industry = optionalText('account', 'industry', input.industry, MAX_LABEL_CHARS);
    if (!industry.ok) return industry;
    changes.industry = industry.value;
  }
  if (input.sizeBand !== undefined) {
    const band = sizeBand(input.sizeBand);
    if (!band.ok) return band;
    changes.sizeBand = band.value;
  }
  if (input.region !== undefined) {
    const region = optionalText('account', 'region', input.region, MAX_LABEL_CHARS);
    if (!region.ok) return region;
    changes.region = region.value;
  }
  if (input.fit !== undefined) {
    const fit = validateFit(input.fit.score, input.fit.reason);
    if (!fit.ok) return fit;
    changes.fitScore = fit.value.fitScore;
    changes.fitReason = fit.value.fitReason;
  }
  if (input.status !== undefined) {
    if (!oneOf(ACCOUNT_STATUSES, input.status)) {
      return err(invalid('account', 'status', 'unknown account status'));
    }
    changes.status = input.status;
  }
  if (Object.keys(changes).length === 0) {
    return err(invalid('account', 'body', 'nothing to change'));
  }
  return ok(changes);
}
