import type { Membership } from '../api/client';

/**
 * Who may connect a brand's Page and switch auto-posting (ADR 0053 §4), from the permissions
 * GET /v1/me reports, so the page never offers what the API would refuse.
 */
export const managesPosting = (membership: Pick<Membership, 'permissions'>): boolean =>
  membership.permissions.includes('content.publish.manage');
