import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { STATUSES, type RequirementStatus } from './readiness.js';
import { findRequirement, OWNERS, type Owner } from './registry.js';

export const MAX_NOTE_CHARS = 1_000;
export const MAX_EVIDENCE_URL_LENGTH = 2_048;

/** A status change as it arrives: untrusted, from a person or a chat over MCP. */
export interface StatusChangeInput {
  readonly key: string;
  readonly status: string;
  readonly owner?: string | undefined;
  readonly note?: string | undefined;
  readonly evidenceUrl?: string | undefined;
}

/** A validated change to a manual requirement, ready to store. */
export interface StatusChange {
  readonly key: string;
  readonly status: RequirementStatus;
  readonly owner: Owner;
  readonly note: string | null;
  readonly evidenceUrl: string | null;
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid requirement status: ${message}`, {
    details: { field },
  });
}

const isStatus = (value: string): value is RequirementStatus =>
  (STATUSES as readonly string[]).includes(value);
const isOwner = (value: string): value is Owner => (OWNERS as readonly string[]).includes(value);

/** Characters as PostgreSQL counts them (code points, not UTF-16 units). */
const charLength = (value: string): number => Array.from(value).length;

/** An absolute https URL in its canonical form, or undefined when it is not one. */
function httpsUrl(value: string): string | undefined {
  if (/\s/.test(value)) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' || parsed.href.length > MAX_EVIDENCE_URL_LENGTH) {
    return undefined;
  }
  return parsed.href;
}

/**
 * Checks a change against the registry and the table's invariants:
 * - `NOT_FOUND` for a key the registry does not know
 * - `VALIDATION_FAILED` for an automatic requirement (derived, never set by hand), an unknown
 *   status or owner, a note over 1,000 characters, an evidence link that is not https, or
 *   `verified` with neither a note nor a link (verified always says how)
 * An absent owner falls back to the requirement's default; blank text means none.
 */
export function validateStatusChange(input: StatusChangeInput): Result<StatusChange, AppError> {
  const requirement = findRequirement(input.key);
  if (requirement === undefined) {
    return err(
      new AppError('NOT_FOUND', 'Unknown data requirement', { details: { field: 'key' } }),
    );
  }
  if (requirement.source === 'auto') {
    return err(invalid('key', 'this requirement is derived from system data'));
  }
  if (!isStatus(input.status)) return err(invalid('status', 'unknown status'));
  const owner = input.owner ?? requirement.defaultOwner;
  if (!isOwner(owner)) return err(invalid('owner', 'owner must be agency or client'));

  const note = input.note?.trim() ?? '';
  if (charLength(note) > MAX_NOTE_CHARS) {
    return err(invalid('note', `note must be at most ${String(MAX_NOTE_CHARS)} characters`));
  }
  const rawUrl = input.evidenceUrl?.trim() ?? '';
  const evidenceUrl = rawUrl === '' ? null : httpsUrl(rawUrl);
  if (evidenceUrl === undefined) {
    return err(invalid('evidenceUrl', 'evidence must be an https link'));
  }
  if (input.status === 'verified' && note === '' && evidenceUrl === null) {
    return err(invalid('evidenceUrl', 'a verified requirement needs a note or an evidence link'));
  }
  return ok({
    key: requirement.key,
    status: input.status,
    owner,
    note: note === '' ? null : note,
    evidenceUrl,
  });
}
