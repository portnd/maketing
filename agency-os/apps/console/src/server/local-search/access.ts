import type { Membership } from '../api/client';

/**
 * What the Local Search tab offers a member (ADR 0050), from the permissions GET /v1/me reports:
 * the same table the API enforces, so the page never offers what the API would refuse.
 */
export interface LocalSearchAccess {
  /** Record listings, ratings and imports; draft, submit and mark done; resolve; plan pages. */
  readonly write: boolean;
  /** Approve or reject a public reply or a review request before a person posts or sends it. */
  readonly approve: boolean;
}

export function localSearchAccess(membership: Pick<Membership, 'permissions'>): LocalSearchAccess {
  return {
    write: membership.permissions.includes('local_search.write'),
    approve: membership.permissions.includes('local_search.approve'),
  };
}
