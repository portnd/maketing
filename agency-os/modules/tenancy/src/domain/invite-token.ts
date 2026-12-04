import { AppError, err, ok, type Brand, type Result } from '@agency-os/kernel';
import { createHash } from 'node:crypto';

/**
 * The secret in an invite link: 32 random bytes as unpadded base64url (43 characters). It is
 * shown once to whoever created the invitation and never stored; the database keeps only its
 * SHA-256, which cannot be turned back into a working link (ADR 0048).
 */
export type InviteToken = Brand<string, 'InviteToken'>;

export const INVITE_TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function encodeInviteToken(bytes: Uint8Array): InviteToken {
  if (bytes.length !== INVITE_TOKEN_BYTES) {
    throw new RangeError(`An invite token needs exactly ${String(INVITE_TOKEN_BYTES)} bytes`);
  }
  return Buffer.from(bytes).toString('base64url') as InviteToken;
}

/** Any malformed token gets the same answer as an unknown one. */
export function parseInviteToken(raw: string): Result<InviteToken, AppError> {
  return TOKEN_PATTERN.test(raw)
    ? ok(raw as InviteToken)
    : err(new AppError('NOT_FOUND', 'Invitation not found'));
}

/** SHA-256 of the token as lower-case hex, the form core.current_invitation_token_sha256() reads. */
export function hashInviteToken(token: InviteToken): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
