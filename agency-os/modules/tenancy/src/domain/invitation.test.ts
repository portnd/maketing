import type { AppError, Result, TenantId, UserId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  acceptInvitation,
  INVITATION_TTL_MS,
  invitationStatus,
  openInvitation,
  revokeInvitation,
  supersedeInvitation,
  type Invitation,
  type InvitationId,
} from './invitation.js';
import type { Email } from './values.js';

const now = new Date('2026-12-04T03:00:00.000Z');
const at = (ms: number) => new Date(now.getTime() + ms);
const invitee = '00000000-0000-7000-8000-0000000000b1' as UserId;

const pending = (): Invitation =>
  openInvitation({
    id: '00000000-0000-7000-8000-0000000000e1' as InvitationId,
    tenantId: '00000000-0000-7000-8000-00000000000a' as TenantId,
    email: 'somchai@je-solar.co.th' as Email,
    role: 'client_admin',
    createdBy: '00000000-0000-7000-8000-0000000000a1' as UserId,
    now,
  });

const reasonOf = (result: Result<unknown, AppError>) =>
  result.ok ? undefined : result.error.details?.['reason'];

/** Any instant from a day before the invitation to well past its expiry. */
const instant = fc.integer({ min: -86_400_000, max: 2 * INVITATION_TTL_MS }).map(at);

describe('openInvitation', () => {
  it('expires 72 hours after it is created', () => {
    const invitation = pending();
    expect(invitation.createdAt).toEqual(now);
    expect(invitation.expiresAt).toEqual(at(72 * 3_600_000));
    expect(invitation.accepted).toBeUndefined();
    expect(invitation.revokedAt).toBeUndefined();
  });
});

describe('invitationStatus', () => {
  it('is pending strictly before the expiry instant and expired from it on', () => {
    expect(invitationStatus(pending(), at(INVITATION_TTL_MS - 1))).toBe('pending');
    expect(invitationStatus(pending(), at(INVITATION_TTL_MS))).toBe('expired');
  });

  it('reports accepted and revoked whatever the time', () => {
    fc.assert(
      fc.property(instant, (when) => {
        expect(invitationStatus({ ...pending(), accepted: { at: now, by: invitee } }, when)).toBe(
          'accepted',
        );
        expect(invitationStatus({ ...pending(), revokedAt: now }, when)).toBe('revoked');
      }),
    );
  });
});

describe('acceptInvitation', () => {
  it('accepts a pending invitation once and records who and when', () => {
    const accepted = acceptInvitation(pending(), invitee, at(1_000));
    expect(accepted.ok && accepted.value.accepted).toEqual({ at: at(1_000), by: invitee });
  });

  it('is single use: an accepted invitation can never be accepted again', () => {
    fc.assert(
      fc.property(instant, instant, (first, second) => {
        const accepted: Invitation = { ...pending(), accepted: { at: first, by: invitee } };
        expect(reasonOf(acceptInvitation(accepted, invitee, second))).toBe('invitation_accepted');
      }),
    );
  });

  it('accepts exactly when the invitation is pending (property)', () => {
    fc.assert(
      fc.property(instant, (when) => {
        const result = acceptInvitation(pending(), invitee, when);
        const pendingThen = when.getTime() < pending().expiresAt.getTime();
        expect(result.ok).toBe(pendingThen);
        expect(reasonOf(result)).toBe(pendingThen ? undefined : 'invitation_expired');
      }),
    );
  });

  it('refuses a revoked invitation', () => {
    expect(reasonOf(acceptInvitation({ ...pending(), revokedAt: now }, invitee, now))).toBe(
      'invitation_revoked',
    );
  });
});

describe('supersedeInvitation', () => {
  it('retires an open invitation so its link stops working', () => {
    const superseded = supersedeInvitation(pending(), at(5));
    expect(superseded.revokedAt).toEqual(at(5));
    expect(invitationStatus(superseded, at(6))).toBe('revoked');
  });
});

describe('revokeInvitation', () => {
  it('revokes a pending invitation, after which it cannot be accepted', () => {
    const revoked = revokeInvitation(pending(), at(10));
    expect(revoked.ok && revoked.value.revokedAt).toEqual(at(10));
    if (!revoked.ok) return;
    expect(reasonOf(acceptInvitation(revoked.value, invitee, at(20)))).toBe('invitation_revoked');
  });

  it('may clear an expired invitation', () => {
    expect(revokeInvitation(pending(), at(INVITATION_TTL_MS + 1)).ok).toBe(true);
  });

  it('refuses an accepted or already revoked invitation', () => {
    expect(
      reasonOf(revokeInvitation({ ...pending(), accepted: { at: now, by: invitee } }, now)),
    ).toBe('invitation_accepted');
    expect(reasonOf(revokeInvitation({ ...pending(), revokedAt: now }, now))).toBe(
      'invitation_revoked',
    );
  });
});
