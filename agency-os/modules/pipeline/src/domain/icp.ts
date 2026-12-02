import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import {
  DEFAULT_STAGE_PROBABILITIES,
  validateStageProbabilities,
  type StageProbabilities,
} from './deal.js';
import { invalid, labelList, oneOf, optionalText } from './validation.js';

/**
 * The Ideal Customer Profile of a brand's B2B sales (ACTION_PLAN §6 W10): which organisations
 * to look for and whom to reach there. It steers account research in chat and the fit score;
 * the brand's pipeline settings (stage probabilities) live beside it.
 */

/** Employee head-count bands, the way company registries and LinkedIn group them. */
export const SIZE_BANDS = [
  '1_10',
  '11_50',
  '51_200',
  '201_500',
  '501_1000',
  '1001_5000',
  '5001_plus',
] as const;
export type SizeBand = (typeof SIZE_BANDS)[number];

export const ICP_LIMITS = {
  industries: { maxItems: 20, maxChars: 100 },
  regions: { maxItems: 20, maxChars: 100 },
  roles: { maxItems: 20, maxChars: 100 },
  notesChars: 2_000,
} as const;

export interface Icp {
  readonly industries: readonly string[];
  readonly sizeBands: readonly SizeBand[];
  readonly regions: readonly string[];
  readonly roles: readonly string[];
  readonly notes: string | null;
}

/** A brand's ICP and pipeline settings, as stored. */
export interface PipelineSettings {
  readonly icp: Icp;
  readonly stageProbabilities: StageProbabilities;
}

/** Nothing configured yet: an empty ICP and the default probabilities. */
export const DEFAULT_SETTINGS: PipelineSettings = {
  icp: { industries: [], sizeBands: [], regions: [], roles: [], notes: null },
  stageProbabilities: DEFAULT_STAGE_PROBABILITIES,
};

export interface PipelineSettingsInput {
  readonly industries: readonly string[];
  readonly sizeBands: readonly string[];
  readonly regions: readonly string[];
  readonly roles: readonly string[];
  readonly notes?: string | undefined;
  /** Left out: the defaults. */
  readonly stageProbabilities?: Readonly<Record<string, unknown>> | undefined;
}

/**
 * Checks an ICP: label lists trimmed and deduplicated (case-insensitive), size bands from the
 * closed list, notes up to 2,000 characters, and the stage probabilities (see
 * {@link validateStageProbabilities}).
 */
export function validatePipelineSettings(
  input: PipelineSettingsInput,
): Result<PipelineSettings, AppError> {
  const industries = labelList('ICP', 'industries', input.industries, ICP_LIMITS.industries);
  if (!industries.ok) return industries;
  const regions = labelList('ICP', 'regions', input.regions, ICP_LIMITS.regions);
  if (!regions.ok) return regions;
  const roles = labelList('ICP', 'roles', input.roles, ICP_LIMITS.roles);
  if (!roles.ok) return roles;
  const sizeBands: SizeBand[] = [];
  for (const band of input.sizeBands) {
    if (!oneOf(SIZE_BANDS, band)) {
      return err(invalid('ICP', 'sizeBands', 'unknown company size band'));
    }
    if (!sizeBands.includes(band)) sizeBands.push(band);
  }
  // Stored in the list's order, so the same ICP always reads back the same way.
  sizeBands.sort((a, b) => SIZE_BANDS.indexOf(a) - SIZE_BANDS.indexOf(b));
  const notes = optionalText('ICP', 'notes', input.notes, ICP_LIMITS.notesChars);
  if (!notes.ok) return notes;
  const probabilities =
    input.stageProbabilities === undefined
      ? ok(DEFAULT_STAGE_PROBABILITIES)
      : validateStageProbabilities(input.stageProbabilities);
  if (!probabilities.ok) return probabilities;
  return ok({
    icp: {
      industries: industries.value,
      sizeBands,
      regions: regions.value,
      roles: roles.value,
      notes: notes.value,
    },
    stageProbabilities: probabilities.value,
  });
}
