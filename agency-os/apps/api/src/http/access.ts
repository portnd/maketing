import type { TenantId, UserId } from '@agency-os/kernel';
import { roleGrants, type Permission, type Role } from '../auth/permissions.js';
import type { ContentAccessScope, TenantAccessScope } from '../ports.js';

/**
 * Every route must declare how it may be accessed. There is no default: a route
 * without `config.access` makes the application refuse to start.
 */
export type RouteAccess =
  | { readonly kind: 'public' }
  | { readonly kind: 'authenticated' }
  | { readonly kind: 'tenant'; readonly permission: Permission }
  /** Platform operators only (core.platform_operators, ADR 0048): outside every tenant. */
  | { readonly kind: 'platform' };

export const access = {
  public: (): RouteAccess => ({ kind: 'public' }),
  authenticated: (): RouteAccess => ({ kind: 'authenticated' }),
  tenant: (permission: Permission): RouteAccess => ({ kind: 'tenant', permission }),
  platform: (): RouteAccess => ({ kind: 'platform' }),
};

export interface Principal {
  readonly userId: UserId;
  readonly subject: string;
  readonly tenant?: { readonly tenantId: TenantId; readonly role: Role };
  /** Set by the authorization hook on platform routes only. */
  readonly platformOperator?: true;
}

/** The authentication hook guarantees a principal on every non-public route. */
export function requirePrincipal(principal: Principal | undefined): Principal {
  if (!principal) {
    throw new Error('Protected route reached without an authenticated principal');
  }
  return principal;
}

/**
 * The scope a tenant route acts in. The authorization hook sets `principal.tenant`
 * before any tenant handler runs; reaching a handler without it is a wiring bug.
 */
export function requireTenantScope(principal: Principal | undefined): TenantAccessScope {
  if (!principal?.tenant) {
    throw new Error('Tenant route reached without tenant authorization');
  }
  return { tenantId: principal.tenant.tenantId, userId: principal.userId };
}

/**
 * A tenant scope that also says which side of the content review the caller stands on (ADR 0055).
 * Only roles that may see unfinished work are the team; every other role is the client.
 */
export function requireContentScope(principal: Principal | undefined): ContentAccessScope {
  const scope = requireTenantScope(principal);
  const role = principal?.tenant?.role;
  return {
    ...scope,
    side: role !== undefined && roleGrants(role, 'content.draft.read') ? 'team' : 'client',
  };
}

/**
 * The operator a platform route acts as. The authorization hook sets `platformOperator` before
 * any platform handler runs; reaching a handler without it is a wiring bug.
 */
export function requirePlatformOperator(principal: Principal | undefined): UserId {
  if (principal?.platformOperator !== true) {
    throw new Error('Platform route reached without operator authorization');
  }
  return principal.userId;
}

declare module 'fastify' {
  interface FastifyContextConfig {
    access?: RouteAccess;
  }
  interface FastifyRequest {
    principal: Principal | undefined;
  }
}
