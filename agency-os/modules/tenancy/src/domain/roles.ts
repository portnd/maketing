/**
 * Membership roles (mirrors the CHECK on core.memberships.role and core.invitations.role) and who
 * may hand them out (ADR 0045). The API's permission table decides what each role may do; this
 * decides only which roles a manager may assign, change or remove.
 */
export const MEMBER_ROLES = [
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

export type MemberRole = (typeof MEMBER_ROLES)[number];

/** The client's own people. A client admin manages these and nothing else. */
export const CLIENT_ROLES: readonly MemberRole[] = [
  'client_admin',
  'client_approver',
  'client_viewer',
];

/** Who is managing members: a member of the tenant with a role, or a platform operator. */
export type MemberManager =
  { readonly kind: 'member'; readonly role: MemberRole } | { readonly kind: 'operator' };

export function isMemberRole(value: string): value is MemberRole {
  return (MEMBER_ROLES as readonly string[]).includes(value);
}

/**
 * Whether `manager` may give someone `role`, or change or remove a member who holds it. Platform
 * operators and the agency owner manage every role; a client admin manages client roles only (so
 * the client can run its own team but never grant itself agency access); nobody else manages.
 */
export function mayManageRole(manager: MemberManager, role: MemberRole): boolean {
  if (manager.kind === 'operator') return true;
  if (manager.role === 'agency_owner') return true;
  if (manager.role === 'client_admin') return CLIENT_ROLES.includes(role);
  return false;
}
