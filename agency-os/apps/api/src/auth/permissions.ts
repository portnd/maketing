/** Mirrors the CHECK constraint on core.memberships.role. */
export const ROLES = [
  'agency_owner',
  'strategist',
  'creative',
  'engineer',
  'performance',
  'ops',
  'client_admin',
  'client_approver',
  'client_viewer',
] as const;

export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'tenant.read',
  'audit.verify',
  'approval.read',
  'approval.decide',
  'brand.read',
  'brand.write',
  'brand.profile.approve',
  'brand.erase',
  'analytics.read',
  'analytics.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * Role → permission grants. Deny by default: a permission not listed here is
 * not granted, and every new permission must be added explicitly per role.
 */
/*
 * Brand Brain (ADR 0024):
 * - brand.read: everyone on the account reads brand knowledge and searches it.
 * - brand.write: people who author brand material (agency strategy and creative, the client admin).
 * - brand.profile.approve: the sign-off ACTION_PLAN §8.1 requires: the Creative Director side
 *   (agency_owner, creative) and the client side (client_admin, client_approver).
 * - brand.erase: PDPA erasure. The client is the data controller, so its admin can erase; the
 *   agency owner can act on a client's written instruction.
 *
 * Analytics (ADR 0028, 0032):
 * - analytics.read: everyone who reads the brand sees its data connections and their sync state,
 *   its reports (daily, SEO, weekly summary) and the anomalies found on its metrics.
 * - analytics.manage: connecting, pausing and resuming data sources and acknowledging anomalies:
 *   the people who run the account's marketing (agency_owner, strategist, performance) and the
 *   client's admin, whose accounts they are.
 */
const GRANTS: Readonly<Record<Role, readonly Permission[]>> = {
  agency_owner: [
    'tenant.read',
    'audit.verify',
    'approval.read',
    'approval.decide',
    'brand.read',
    'brand.write',
    'brand.profile.approve',
    'brand.erase',
    'analytics.read',
    'analytics.manage',
  ],
  strategist: [
    'tenant.read',
    'approval.read',
    'approval.decide',
    'brand.read',
    'brand.write',
    'analytics.read',
    'analytics.manage',
  ],
  creative: [
    'tenant.read',
    'approval.read',
    'approval.decide',
    'brand.read',
    'brand.write',
    'brand.profile.approve',
    'analytics.read',
  ],
  // Engineers operate the platform; they do not approve or author client-facing material.
  engineer: ['tenant.read', 'audit.verify', 'approval.read', 'brand.read', 'analytics.read'],
  performance: [
    'tenant.read',
    'approval.read',
    'approval.decide',
    'brand.read',
    'analytics.read',
    'analytics.manage',
  ],
  ops: ['tenant.read', 'approval.read', 'approval.decide', 'brand.read', 'analytics.read'],
  client_admin: [
    'tenant.read',
    'audit.verify',
    'approval.read',
    'approval.decide',
    'brand.read',
    'brand.write',
    'brand.profile.approve',
    'brand.erase',
    'analytics.read',
    'analytics.manage',
  ],
  client_approver: [
    'tenant.read',
    'approval.read',
    'approval.decide',
    'brand.read',
    'brand.profile.approve',
    'analytics.read',
  ],
  client_viewer: ['tenant.read', 'approval.read', 'brand.read', 'analytics.read'],
};

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function roleGrants(role: Role, permission: Permission): boolean {
  return GRANTS[role].includes(permission);
}
