import {
  AppError,
  err,
  ok,
  type Brand,
  type Id,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import { createHash } from 'node:crypto';
import { charLength } from './content-item.js';

/**
 * A small program on the agency's computer that starts Claude as soon as an order waits (ADR 0066).
 * It holds a key of its own that can only wait for orders, say how the computer is doing, and say
 * that Claude still runs on an order; Claude still takes each order under a person's own login.
 */

export type ProductionHelperId = Id<'ProductionHelperId'>;

/**
 * The helper's key: 32 random bytes as unpadded base64url (43 characters). Shown once to whoever
 * connected the computer; the database keeps only its SHA-256.
 */
export type HelperToken = Brand<string, 'HelperToken'>;

export const HELPER_TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const MAX_HELPER_NAME_CHARS = 80;
/** As many Claude runs as one computer may have going at once. */
export const MAX_HELPER_RUNNING = 8;
/** What a helper may say it has free; more than any disk it could have. */
export const MAX_HELPER_DISK_GB = 100_000;
/** The column holds one decimal and five digits before it (numeric(6,1)). */
const STORED_DISK_GB_LIMIT = 99_999.9;
/** A helper asks again within seconds; one silent for longer than this is off. */
export const HELPER_ONLINE_MS = 45_000;
/** Orders a helper is told about at once; it starts one run and asks again. */
export const MAX_WAITING_FOR_HELPER = 5;

export interface ProductionHelper {
  readonly id: ProductionHelperId;
  readonly tenantId: TenantId;
  readonly name: string;
  readonly createdBy: UserId;
  readonly createdAt: Date;
  readonly lastSeenAt: Date | null;
  readonly diskFreeGb: number | null;
  readonly running: number | null;
  readonly revokedAt: Date | null;
}

/** What a helper says each time it asks. */
export interface HelperHeartbeat {
  readonly running: number;
  readonly diskFreeGb: number;
}

/** Whether the workspace has a computer on, and how it was the last time it asked. */
export type HelperPresence =
  | { readonly online: false; readonly seen: null }
  | {
      readonly online: boolean;
      readonly seen: {
        readonly at: Date;
        readonly diskFreeGb: number;
        readonly running: number;
      };
    };

export function encodeHelperToken(bytes: Uint8Array): HelperToken {
  if (bytes.length !== HELPER_TOKEN_BYTES) {
    throw new RangeError(`A helper key needs exactly ${String(HELPER_TOKEN_BYTES)} bytes`);
  }
  return Buffer.from(bytes).toString('base64url') as HelperToken;
}

/** Any malformed key gets the same answer as an unknown one. */
export function parseHelperToken(raw: string): Result<HelperToken, AppError> {
  return TOKEN_PATTERN.test(raw) ? ok(raw as HelperToken) : err(unknownHelper());
}

/** SHA-256 of the key as lower-case hex, the form content.current_production_helper_token_sha256() reads. */
export function hashHelperToken(token: HelperToken): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Nothing about why: an unknown, revoked or malformed key all read the same. */
export const unknownHelper = (): AppError =>
  new AppError('UNAUTHENTICATED', 'Unknown production helper');

/** A name a person can tell computers apart by, such as "Mac ที่ออฟฟิศ". */
export function checkHelperName(raw: string): Result<string, AppError> {
  const name = raw.trim();
  const length = charLength(name);
  // Control characters would break the line the console shows it on.
  if (length < 1 || length > MAX_HELPER_NAME_CHARS || /\p{Cc}/u.test(name)) {
    return err(
      new AppError(
        'VALIDATION_FAILED',
        `A helper name is 1 to ${String(MAX_HELPER_NAME_CHARS)} characters on one line`,
        { details: { reason: 'helper_name_invalid' } },
      ),
    );
  }
  return ok(name);
}

/** A whole number of runs within reach, and a finite amount of free disk, kept to one decimal. */
export function checkHeartbeat(raw: HelperHeartbeat): Result<HelperHeartbeat, AppError> {
  const { running, diskFreeGb } = raw;
  if (
    !Number.isInteger(running) ||
    running < 0 ||
    running > MAX_HELPER_RUNNING ||
    !Number.isFinite(diskFreeGb) ||
    diskFreeGb < 0 ||
    diskFreeGb > MAX_HELPER_DISK_GB
  ) {
    return err(
      new AppError('VALIDATION_FAILED', 'The helper report is out of range', {
        details: { reason: 'heartbeat_invalid' },
      }),
    );
  }
  // More than the column holds is still "plenty"; nobody reads the last tenth of a terabyte.
  return ok({
    running,
    diskFreeGb: Math.min(Math.round(diskFreeGb * 10) / 10, STORED_DISK_GB_LIMIT),
  });
}

export function connectHelper(command: {
  readonly id: ProductionHelperId;
  readonly tenantId: TenantId;
  readonly name: string;
  readonly by: UserId;
  readonly now: Date;
}): Result<ProductionHelper, AppError> {
  const name = checkHelperName(command.name);
  if (!name.ok) return name;
  return ok({
    id: command.id,
    tenantId: command.tenantId,
    name: name.value,
    createdBy: command.by,
    createdAt: command.now,
    lastSeenAt: null,
    diskFreeGb: null,
    running: null,
    revokedAt: null,
  });
}

export const isOnline = (helper: ProductionHelper, now: Date): boolean =>
  helper.revokedAt === null &&
  helper.lastSeenAt !== null &&
  now.getTime() - helper.lastSeenAt.getTime() <= HELPER_ONLINE_MS;

/**
 * The workspace's presence from the helper that asked last among those still connected. Online
 * when it asked within {@link HELPER_ONLINE_MS}; a clock a little ahead of the helper's still
 * counts as now.
 */
type Seen = ProductionHelper & {
  readonly lastSeenAt: Date;
  readonly diskFreeGb: number;
  readonly running: number;
};

const hasReported = (helper: ProductionHelper): helper is Seen =>
  helper.revokedAt === null &&
  helper.lastSeenAt !== null &&
  helper.diskFreeGb !== null &&
  helper.running !== null;

export function presenceOf(helpers: readonly ProductionHelper[], now: Date): HelperPresence {
  const latest = helpers
    .filter(hasReported)
    .reduce<Seen | undefined>(
      (best, helper) => (best === undefined || helper.lastSeenAt > best.lastSeenAt ? helper : best),
      undefined,
    );
  if (latest === undefined) return { online: false, seen: null };
  return {
    online: isOnline(latest, now),
    seen: { at: latest.lastSeenAt, diskFreeGb: latest.diskFreeGb, running: latest.running },
  };
}
