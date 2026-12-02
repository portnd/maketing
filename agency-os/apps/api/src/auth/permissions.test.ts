import { describe, expect, it } from 'vitest';
import {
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
  // feedback.read, feedback.write, feedback.approve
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
  ];
  const rows: Record<Role, Row> = {
    agency_owner: [T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T],
    strategist: [T, F, T, T, T, T, F, F, T, T, T, F, F, F, T, T, T, T, T, F, T, T, F],
    creative: [T, F, T, T, T, T, T, F, T, F, F, F, F, F, T, F, F, T, T, T, T, T, T],
    engineer: [T, T, T, F, T, F, F, F, T, F, T, F, F, F, F, F, F, T, F, F, T, F, F],
    performance: [T, F, T, T, T, F, F, F, T, T, T, F, F, F, F, F, F, T, F, F, T, F, F],
    ops: [T, F, T, T, T, F, F, F, T, F, T, T, T, T, T, T, F, T, F, F, T, T, F],
    client_admin: [T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T, T],
    client_approver: [T, F, T, T, T, F, T, F, T, F, T, F, F, F, T, F, T, T, F, T, T, F, T],
    client_viewer: [T, F, T, F, T, F, F, F, T, F, T, F, F, F, T, F, F, T, F, F, T, F, F],
  };

  it('covers every permission in the matrix', () => {
    expect(PERMISSIONS).toHaveLength(23);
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
