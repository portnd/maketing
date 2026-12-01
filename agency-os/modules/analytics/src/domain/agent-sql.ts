import { AppError, err, ok, type Result } from '@agency-os/kernel';

/** Agent SQL longer than this is not a question, it is a program. */
export const MAX_AGENT_SQL_LENGTH = 4_000;

const STARTS_AS_QUERY = /^(select|with)\b/i;

/**
 * A first, cheap gate for SQL an agent wrote (ADR 0028 §5): one `SELECT` or `WITH` statement,
 * no comments (they can hide a second statement from a reader), no statement separators. It is
 * defence in depth only: the read-only role, the read-only transaction and RLS are what actually
 * stop a write or a cross-tenant read.
 */
export function checkAgentSql(text: string): Result<string, AppError> {
  const trimmed = text.trim().replace(/;\s*$/, '').trim();
  const reject = (message: string) =>
    err(new AppError('VALIDATION_FAILED', `Query rejected: ${message}`));
  if (trimmed.length === 0) return reject('it is empty');
  if (trimmed.length > MAX_AGENT_SQL_LENGTH) {
    return reject(`it is longer than ${String(MAX_AGENT_SQL_LENGTH)} characters`);
  }
  if (trimmed.includes('--') || trimmed.includes('/*')) return reject('comments are not allowed');
  if (trimmed.includes(';')) return reject('only one statement is allowed');
  if (!STARTS_AS_QUERY.test(trimmed)) return reject('only SELECT or WITH queries are allowed');
  return ok(trimmed);
}
