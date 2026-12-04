import { describe, expect, it } from 'vitest';
import {
  CLIENT_ROLES,
  isMemberRole,
  mayManageRole,
  MEMBER_ROLES,
  type MemberRole,
} from './roles.js';

const AGENCY_ROLES = MEMBER_ROLES.filter((role) => !CLIENT_ROLES.includes(role));

describe('mayManageRole', () => {
  it.each(MEMBER_ROLES)('lets a platform operator manage %s', (role) => {
    expect(mayManageRole({ kind: 'operator' }, role)).toBe(true);
  });

  it.each(MEMBER_ROLES)('lets the agency owner manage %s', (role) => {
    expect(mayManageRole({ kind: 'member', role: 'agency_owner' }, role)).toBe(true);
  });

  it.each(CLIENT_ROLES)('lets a client admin manage the client role %s', (role) => {
    expect(mayManageRole({ kind: 'member', role: 'client_admin' }, role)).toBe(true);
  });

  it.each(AGENCY_ROLES)('never lets a client admin grant or touch the agency role %s', (role) => {
    expect(mayManageRole({ kind: 'member', role: 'client_admin' }, role)).toBe(false);
  });

  const nonManagers = MEMBER_ROLES.filter(
    (role) => role !== 'agency_owner' && role !== 'client_admin',
  );
  it.each(nonManagers.flatMap((manager) => MEMBER_ROLES.map((role) => [manager, role] as const)))(
    'denies %s managing %s',
    (manager: MemberRole, role: MemberRole) => {
      expect(mayManageRole({ kind: 'member', role: manager }, role)).toBe(false);
    },
  );
});

describe('isMemberRole', () => {
  it.each(MEMBER_ROLES)('accepts %s', (role) => {
    expect(isMemberRole(role)).toBe(true);
  });

  it.each(['owner', 'AGENCY_OWNER', '', 'platform_operator'])('rejects %j', (value) => {
    expect(isMemberRole(value)).toBe(false);
  });
});
