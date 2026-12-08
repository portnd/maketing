import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { invalid } from './validation.js';

/**
 * Where a survey stands (ADR 0051 §9). Staff move it; `won`, `lost` and `withdrawn` are final.
 * `withdrawn` is the customer's choice (they asked us to stop), `lost` is ours to record.
 */
export const INTAKE_STATUSES = [
  'new',
  'contacted',
  'survey_scheduled',
  'surveyed',
  'quoted',
  'won',
  'lost',
  'withdrawn',
] as const;
export type IntakeStatus = (typeof INTAKE_STATUSES)[number];

const ENDINGS = ['lost', 'withdrawn'] as const satisfies readonly IntakeStatus[];

const NEXT: Readonly<Record<IntakeStatus, readonly IntakeStatus[]>> = {
  new: ['contacted', 'survey_scheduled', ...ENDINGS],
  contacted: ['survey_scheduled', ...ENDINGS],
  // Back to `contacted` when the visit is called off and has to be rearranged.
  survey_scheduled: ['surveyed', 'contacted', ...ENDINGS],
  surveyed: ['quoted', ...ENDINGS],
  quoted: ['won', 'quoted', ...ENDINGS],
  won: [],
  lost: [],
  withdrawn: [],
};

export function isFinalStatus(status: IntakeStatus): boolean {
  return NEXT[status].length === 0;
}

export interface StatusChange {
  readonly to: IntakeStatus;
  /** Required when moving to `quoted` (a revised quote moves `quoted` → `quoted`). */
  readonly quoteSatang?: number | null;
}

export const MAX_QUOTE_SATANG = 100_000_000_000;

/** Checks a move and returns the quote to store with it (`null` unless quoted). */
export function changeStatus(
  from: IntakeStatus,
  change: StatusChange,
): Result<{ readonly status: IntakeStatus; readonly quoteSatang: number | null }, AppError> {
  if (!NEXT[from].includes(change.to)) {
    return err(invalid('intake status', 'status', `cannot move from ${from} to ${change.to}`));
  }
  if (change.to !== 'quoted') return ok({ status: change.to, quoteSatang: null });
  const quote = change.quoteSatang;
  if (
    quote === undefined ||
    quote === null ||
    !Number.isSafeInteger(quote) ||
    quote < 1 ||
    quote > MAX_QUOTE_SATANG
  ) {
    return err(invalid('intake status', 'quoteSatang', 'a quote needs its amount in satang'));
  }
  return ok({ status: 'quoted', quoteSatang: quote });
}
