import { AppError, err, ok, type Result } from '@agency-os/kernel';

/** Purposes label spend and traces; long enough for `area.task_name`, short enough to index. */
export const MAX_PURPOSE_LENGTH = 100;
// Linear-time: each segment starts after a literal '.', which no character class contains,
// so there is exactly one way to match any input. Input length is also capped before matching.
const PURPOSE_FORMAT = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

/** Validates a call's purpose: dotted lower snake case, e.g. `brand_brain.profile_extract`. */
export function validatePurpose(purpose: string, kind: string): Result<string, AppError> {
  if (
    purpose.length > MAX_PURPOSE_LENGTH ||
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- linear-time pattern, length capped first
    !PURPOSE_FORMAT.test(purpose)
  ) {
    return err(
      new AppError(
        'VALIDATION_FAILED',
        `Invalid ${kind}: purpose must be dotted lower snake case, e.g. brand_brain.profile_extract`,
        { details: { field: 'purpose' } },
      ),
    );
  }
  return ok(purpose);
}
