import type { Membership } from '../api/client';

/**
 * What the launch tab offers a member (ADR 0044 as amended by ADR 0046), from the permissions
 * GET /v1/me reports for them: the same table the API enforces, so the page never offers what the
 * API would refuse.
 */
export interface LaunchAccess {
  /** Intake, approving it, going back a stage and starting the strategy. */
  readonly manage: boolean;
}

export function launchAccess(membership: Pick<Membership, 'permissions'>): LaunchAccess {
  return { manage: membership.permissions.includes('web.launch.manage') };
}
