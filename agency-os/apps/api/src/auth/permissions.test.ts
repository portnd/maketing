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
  const matrix: Record<Role, Record<Permission, boolean>> = {
    agency_owner: { 'tenant.read': true, 'audit.verify': true },
    strategist: { 'tenant.read': true, 'audit.verify': false },
    creative: { 'tenant.read': true, 'audit.verify': false },
    engineer: { 'tenant.read': true, 'audit.verify': true },
    performance: { 'tenant.read': true, 'audit.verify': false },
    ops: { 'tenant.read': true, 'audit.verify': false },
    client_admin: { 'tenant.read': true, 'audit.verify': true },
    client_approver: { 'tenant.read': true, 'audit.verify': false },
    client_viewer: { 'tenant.read': true, 'audit.verify': false },
  };

  const cases = ROLES.flatMap((role) =>
    PERMISSIONS.map((permission) => [role, permission, matrix[role][permission]] as const),
  );

  it.each(cases)('%s → %s = %s', (role, permission, expected) => {
    expect(roleGrants(role, permission)).toBe(expected);
  });
});
