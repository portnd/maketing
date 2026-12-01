import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { z } from 'zod';
import type { ApprovalCursor } from '../ports.js';

const MAX_CURSOR_LENGTH = 256;
const cursorSchema = z.strictObject({ c: z.iso.datetime(), i: z.uuid() });
const idCursorSchema = z.strictObject({ i: z.uuid() });

const invalidCursor = () =>
  err(
    new AppError('VALIDATION_FAILED', 'Invalid pagination cursor', {
      details: { field: 'cursor' },
    }),
  );

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Shape-checks, decodes and validates a token; any failure is the same VALIDATION_FAILED. */
function decode<T>(token: string, schema: z.ZodType<T>): Result<T, AppError> {
  // The length is bounded before the pattern runs, and the pattern is one character class with
  // a single quantifier, so matching is linear: there is nothing to backtrack into.
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- linear pattern on input capped at 256 chars
  if (token.length === 0 || token.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return invalidCursor();
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
  } catch {
    return invalidCursor();
  }
  const parsed = schema.safeParse(decoded);
  return parsed.success ? ok(parsed.data) : invalidCursor();
}

/**
 * Opaque keyset cursor. It is not a security boundary: a tampered cursor can
 * only move within the caller's own tenant, which row-level security enforces.
 */
export function encodeCursor(cursor: ApprovalCursor): string {
  return encode({ c: cursor.createdAt.toISOString(), i: cursor.id });
}

export function decodeCursor(token: string): Result<ApprovalCursor, AppError> {
  const decoded = decode(token, cursorSchema);
  return decoded.ok ? ok({ createdAt: new Date(decoded.value.c), id: decoded.value.i }) : decoded;
}

/** Cursor for keyset pages ordered by a UUIDv7 id, which sorts by creation time. */
export function encodeIdCursor(id: string): string {
  return encode({ i: id });
}

export function decodeIdCursor(token: string): Result<string, AppError> {
  const decoded = decode(token, idCursorSchema);
  return decoded.ok ? ok(decoded.value.i.toLowerCase()) : decoded;
}
