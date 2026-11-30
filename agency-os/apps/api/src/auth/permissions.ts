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

export const PERMISSIONS = ['tenant.read', 'audit.verify'] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * Role → permission grants. Deny by default: a permission not listed here is
 * not granted, and every new permission must be added explicitly per role.
 */
const GRANTS: Readonly<Record<Role, readonly Permission[]>> = {
  agency_owner: ['tenant.read', 'audit.verify'],
  strategist: ['tenant.read'],
  creative: ['tenant.read'],
  engineer: ['tenant.read', 'audit.verify'],
  performance: ['tenant.read'],
  ops: ['tenant.read'],
  client_admin: ['tenant.read', 'audit.verify'],
  client_approver: ['tenant.read'],
  client_viewer: ['tenant.read'],
};

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function roleGrants(role: Role, permission: Permission): boolean {
  return GRANTS[role].includes(permission);
}
