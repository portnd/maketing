import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { z } from 'zod';
import type { ApprovalCursor } from '../ports.js';

const MAX_CURSOR_LENGTH = 256;
const cursorSchema = z.strictObject({ c: z.iso.datetime(), i: z.uuid() });

/**
 * Opaque keyset cursor. It is not a security boundary: a tampered cursor can
 * only move within the caller's own tenant, which row-level security enforces.
 */
export function encodeCursor(cursor: ApprovalCursor): string {
  return Buffer.from(JSON.stringify({ c: cursor.createdAt.toISOString(), i: cursor.id })).toString(
    'base64url',
  );
}

export function decodeCursor(token: string): Result<ApprovalCursor, AppError> {
  const invalid = () =>
    err(
      new AppError('VALIDATION_FAILED', 'Invalid pagination cursor', {
        details: { field: 'cursor' },
      }),
    );
  if (token.length === 0 || token.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return invalid();
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
  } catch {
    return invalid();
  }
  const parsed = cursorSchema.safeParse(decoded);
  return parsed.success ? ok({ createdAt: new Date(parsed.data.c), id: parsed.data.i }) : invalid();
}
