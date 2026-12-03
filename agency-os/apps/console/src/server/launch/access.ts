import type { LaunchGate } from '../api/launch-client';
import type { Membership } from '../api/client';

/**
 * What the launch tab offers a member (ADR 0044), from the permissions GET /v1/me reports for
 * them: the same table the API enforces, so the page never offers what the API would refuse.
 */
export interface LaunchAccess {
  /** Intake, research actions, submitting gates and deciding the research gate. */
  readonly manage: boolean;
  /** Confirming the personas of the launch (the client). */
  readonly approveClient: boolean;
}

export function launchAccess(membership: Pick<Membership, 'permissions'>): LaunchAccess {
  return {
    manage: membership.permissions.includes('web.launch.manage'),
    approveClient: membership.permissions.includes('web.launch.approve_client'),
  };
}

/** Whether this member may decide the given gate. */
export function canDecide(access: LaunchAccess, gate: LaunchGate): boolean {
  return gate === 'research_approved' ? access.manage : access.approveClient;
}
