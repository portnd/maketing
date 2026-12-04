import {
  AppError,
  err,
  ok,
  type Id,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import type { MemberRole } from './roles.js';
import type { Email } from './values.js';

export type InvitationId = Id<'InvitationId'>;

/**
 * How long an invite link works. Long enough to pass a link on by LINE over a weekend, short
 * enough that a forgotten link stops working (ADR 0048). The database allows at most 7 days.
 */
export const INVITATION_TTL_MS = 72 * 60 * 60 * 1000;

export interface Invitation {
  readonly id: InvitationId;
  readonly tenantId: TenantId;
  readonly email: Email;
  readonly role: MemberRole;
  readonly createdBy: UserId;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly accepted?: { readonly at: Date; readonly by: UserId };
  readonly revokedAt?: Date;
}

export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

/** An invitation is usable until it is accepted, revoked or reaches its expiry instant. */
export function invitationStatus(invitation: Invitation, now: Date): InvitationStatus {
  if (invitation.accepted) return 'accepted';
  if (invitation.revokedAt) return 'revoked';
  return now.getTime() < invitation.expiresAt.getTime() ? 'pending' : 'expired';
}

export interface OpenInvitationInput {
  readonly id: InvitationId;
  readonly tenantId: TenantId;
  readonly email: Email;
  readonly role: MemberRole;
  readonly createdBy: UserId;
  readonly now: Date;
}

export function openInvitation(input: OpenInvitationInput): Invitation {
  return {
    id: input.id,
    tenantId: input.tenantId,
    email: input.email,
    role: input.role,
    createdBy: input.createdBy,
    createdAt: input.now,
    expiresAt: new Date(input.now.getTime() + INVITATION_TTL_MS),
  };
}

/** The refusal an invitee sees: a reason they can act on (ask for a new link), nothing more. */
function unusable(status: Exclude<InvitationStatus, 'pending'>): AppError {
  return new AppError('CONFLICT', `The invitation is ${status}`, {
    details: { reason: `invitation_${status}` },
  });
}

/** Accepts a pending invitation exactly once. */
export function acceptInvitation(
  invitation: Invitation,
  by: UserId,
  now: Date,
): Result<Invitation, AppError> {
  const status = invitationStatus(invitation, now);
  if (status !== 'pending') return err(unusable(status));
  return ok({ ...invitation, accepted: { at: now, by } });
}

/** Retires an open invitation because a newer link to the same person replaces it. */
export function supersedeInvitation(invitation: Invitation, now: Date): Invitation {
  return { ...invitation, revokedAt: now };
}

/**
 * Revokes an invitation that was never accepted. An expired one may still be revoked, which
 * clears it from the members page; an accepted or revoked one cannot.
 */
export function revokeInvitation(invitation: Invitation, now: Date): Result<Invitation, AppError> {
  const status = invitationStatus(invitation, now);
  if (status === 'accepted' || status === 'revoked') return err(unusable(status));
  return ok({ ...invitation, revokedAt: now });
}
