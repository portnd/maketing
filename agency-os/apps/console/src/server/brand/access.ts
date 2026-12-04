import type { Membership } from '../api/client';

/**
 * What the brand settings offer a member (ADR 0049), from the permissions GET /v1/me reports:
 * the same table the API enforces, so the page never offers what the API would refuse.
 */
export interface BrandSettingsAccess {
  /**
   * Setting the business model and claim packs: a sign-off like approving the profile
   * (brand.profile.approve), because claim packs switch guards on and off.
   */
  readonly setBusinessModel: boolean;
}

export function brandSettingsAccess(
  membership: Pick<Membership, 'permissions'>,
): BrandSettingsAccess {
  return { setBusinessModel: membership.permissions.includes('brand.profile.approve') };
}
