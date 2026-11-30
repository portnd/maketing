import { v7 as uuidv7 } from 'uuid';
import type { Brand } from './brand.js';
import { AppError } from './errors.js';
import { err, ok, type Result } from './result.js';

/** A canonical (lower-case) UUID branded with the entity it identifies. */
export type Id<B extends string> = Brand<string, B>;

export type TenantId = Id<'TenantId'>;
export type UserId = Id<'UserId'>;
export type MembershipId = Id<'MembershipId'>;
export type AuditEventId = Id<'AuditEventId'>;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * Parses untrusted input into a branded identifier. Accepts any letter case and
 * returns the canonical lower-case form so equality checks are reliable.
 */
export function parseId<B extends string>(kind: B, value: string): Result<Id<B>, AppError> {
  const canonical = value.toLowerCase();
  if (!UUID_PATTERN.test(canonical)) {
    return err(
      new AppError('VALIDATION_FAILED', `Invalid ${kind}: not a UUID`, {
        details: { field: kind },
      }),
    );
  }
  return ok(canonical as Id<B>);
}

/** Generates time-ordered identifiers (UUIDv7) for good B-tree index locality. */
export interface IdGenerator {
  next<B extends string>(): Id<B>;
}

export const uuidV7Generator: IdGenerator = {
  next: <B extends string>() => uuidv7() as Id<B>,
};
