import { isRole, type Role } from '../auth/permissions.js';

/**
 * Narrows a database string to a known union member. The database constrains
 * these values with CHECKs, so a mismatch means schema and code diverged — a bug
 * that must fail loudly rather than flow on as an untyped value.
 */
export function oneOf<T extends string>(allowed: readonly T[], value: string, what: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`Unexpected ${what} value from database`);
  }
  return value as T;
}

export function toRole(value: string): Role {
  if (!isRole(value)) {
    throw new Error('Unexpected membership role value from database');
  }
  return value;
}
