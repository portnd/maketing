import { describe, expect, it } from 'vitest';
import {
  grantedPermissions,
  isRole,
  PERMISSIONS,
  roleGrants,
  ROLES,
  type Permission,
  type Role,
} from './permissions.js';

describe('isRole', () => {
  it.each(ROLES)('accepts %s', (role) => {
    expect(isRole(role)).toBe(true);
  });

  it.each(['admin', 'AGENCY_OWNER', '', 'client_admin '])('rejects %j', (value) => {
    expect(isRole(value)).toBe(false);
  });
});

describe('roleGrants', () => {
  const T = true;
  const F = false;
  // The full matrix, written out so any grant change shows up in review.
  // tenant.read, audit.verify, approval.read, approval.decide,
  // brand.read, brand.write, brand.profile.approve, brand.erase,
  // analytics.read, analytics.manage,
  // booking.read, booking.write, booking.manage, booking.customer.read,
  // pipeline.read, pipeline.write, pipeline.approve,
  // content.read, content.write, content.approve,
  // feedback.read, feedback.write, feedback.approve,
  // growth.read, growth.write
  type Row = [
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
  ];
  const rows: Record<Role, Row> = {
    agency_owner: [T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T],
    strategist: [T, F, T, T, T, T, F, F, T, T, T, F, F, F, T, T, T, T, T, F, T, T, F, T, T],
    creative: [T, F, T, T, T, T, T, F, T, F, F, F, F, F, T, F, F, T, T, T, T, T, T, T, T],
    engineer: [T, T, T, F, T, F, F, F, T, F, T, F, F, F, F, F, F, T, F, F, T, F, F, T, F],
    performance: [T, F, T, T, T, F, F, F, T, T, T, F, F, F, F, F, F, T, F, F, T, F, F, T, T],
    ops: [T, F, T, T, T, F, F, F, T, F, T, T, T, T, T, T, F, T, F, F, T, T, F, T, F],
    client_admin: [T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T],
    client_approver: [T, F, T, T, T, F, T, F, T, F, T, F, F, F, T, F, T, T, F, T, T, F, T, T, F],
    client_viewer: [T, F, T, F, T, F, F, F, T, F, T, F, F, F, T, F, F, T, F, F, T, F, F, T, F],
  };

  it('covers every permission in the matrix', () => {
    expect(PERMISSIONS).toHaveLength(25);
  });
  const matrix = Object.fromEntries(
    Object.entries(rows).map(([role, grants]) => [
      role,
      Object.fromEntries(PERMISSIONS.map((permission, index) => [permission, grants[index]])),
    ]),
  ) as Record<Role, Record<Permission, boolean>>;

  const cases = ROLES.flatMap((role) =>
    PERMISSIONS.map((permission) => [role, permission, matrix[role][permission]] as const),
  );

  it.each(cases)('%s → %s = %s', (role, permission, expected) => {
    expect(roleGrants(role, permission)).toBe(expected);
  });
});

describe('grantedPermissions', () => {
  it.each(ROLES)('lists exactly what %s is granted, in catalogue order', (role) => {
    expect(grantedPermissions(role)).toEqual(
      PERMISSIONS.filter((permission) => roleGrants(role, permission)),
    );
  });

  it('gives the client viewer read access only', () => {
    expect(grantedPermissions('client_viewer')).toEqual([
      'tenant.read',
      'approval.read',
      'brand.read',
      'analytics.read',
      'booking.read',
      'pipeline.read',
      'content.read',
      'feedback.read',
      'growth.read',
    ]);
  });
});

/*
 * The Client Portal (ADR 0039) adds no grant; it relies on these. A change here changes what a
 * client sees or may do in the portal, so it has to be a decision, not a side effect.
 */
describe('client portal capabilities', () => {
  const clientRoles = ['client_admin', 'client_approver', 'client_viewer'] as const;
  const holders = (permission: Permission) =>
    clientRoles.filter((role) => roleGrants(role, permission));

  it.each([
    // Home, reports and the CSV downloads.
    ['analytics.read', clientRoles],
    // The bookings list, without personal data.
    ['booking.read', clientRoles],
    // The pipeline headline and the outreach and proposals waiting for approval.
    ['pipeline.read', clientRoles],
    // Content waiting for approval.
    ['content.read', clientRoles],
    // Deciding: the client signs off what goes out in its name (ACTION_PLAN §4.4).
    ['content.approve', ['client_admin', 'client_approver']],
    ['pipeline.approve', ['client_admin', 'client_approver']],
    // Confirming and cancelling bookings: the client's booking desk.
    ['booking.write', ['client_admin']],
    // Acknowledging anomalies stays with whoever runs the account's marketing.
    ['analytics.manage', ['client_admin']],
    // Customers' personal data is never shown in the portal; only the admin could open it.
    ['booking.customer.read', ['client_admin']],
  ] as const)('%s is held by %j', (permission, roles) => {
    expect(holders(permission)).toEqual(roles);
  });
});
