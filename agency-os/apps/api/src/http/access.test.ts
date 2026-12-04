import type { TenantId, UserId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import { access, requirePlatformOperator, requirePrincipal, requireTenantScope } from './access.js';

// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_username -- fixture UUID, not a credential
const userId = '00000000-0000-7000-8000-000000000001' as UserId;
const tenantId = '00000000-0000-7000-8000-000000000002' as TenantId;

describe('access policies', () => {
  it('builds each policy kind', () => {
    expect(access.public()).toEqual({ kind: 'public' });
    expect(access.authenticated()).toEqual({ kind: 'authenticated' });
    expect(access.tenant('audit.verify')).toEqual({ kind: 'tenant', permission: 'audit.verify' });
    expect(access.platform()).toEqual({ kind: 'platform' });
  });
});

describe('requirePlatformOperator', () => {
  it('returns the operator', () => {
    expect(requirePlatformOperator({ userId, subject: 's', platformOperator: true })).toBe(userId);
  });

  it.each([undefined, { userId, subject: 's' }])(
    'throws when operator authorization is missing (%#)',
    (principal) => {
      expect(() => requirePlatformOperator(principal)).toThrow('without operator authorization');
    },
  );
});

describe('requirePrincipal', () => {
  it('returns the principal', () => {
    expect(requirePrincipal({ userId, subject: 's' })).toEqual({ userId, subject: 's' });
  });

  it('throws when authentication did not run', () => {
    expect(() => requirePrincipal(undefined)).toThrow('without an authenticated principal');
  });
});

describe('requireTenantScope', () => {
  it('returns the authorized tenant scope', () => {
    expect(requireTenantScope({ userId, subject: 's', tenant: { tenantId, role: 'ops' } })).toEqual(
      {
        tenantId,
        userId,
      },
    );
  });

  it.each([undefined, { userId, subject: 's' }])(
    'throws when tenant authorization is missing (%#)',
    (principal) => {
      expect(() => requireTenantScope(principal)).toThrow('without tenant authorization');
    },
  );
});
