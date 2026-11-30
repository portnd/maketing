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
  // tenant.read, audit.verify, approval.read, approval.decide
  const rows: Record<Role, [boolean, boolean, boolean, boolean]> = {
    agency_owner: [T, T, T, T],
    strategist: [T, F, T, T],
    creative: [T, F, T, T],
    engineer: [T, T, T, F],
    performance: [T, F, T, T],
    ops: [T, F, T, T],
    client_admin: [T, T, T, T],
    client_approver: [T, F, T, T],
    client_viewer: [T, F, T, F],
  };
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
