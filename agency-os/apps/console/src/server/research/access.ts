import type { Membership } from '../api/client';

/**
 * What the research tab offers a member (ADR 0046), from the permissions GET /v1/me reports for
 * them: the same table the API enforces, so the page never offers what the API would refuse.
 */
export interface ResearchAccess {
  /** The scope, recording research, measurements, waivers and sending topics to content. */
  readonly write: boolean;
  /** Submitting the dossier, deciding the research gate and reopening approved research. */
  readonly manage: boolean;
}

export function researchAccess(membership: Pick<Membership, 'permissions'>): ResearchAccess {
  return {
    write: membership.permissions.includes('research.write'),
    manage: membership.permissions.includes('research.manage'),
  };
}
