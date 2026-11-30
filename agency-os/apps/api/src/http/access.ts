import type { TenantId, UserId } from '@agency-os/kernel';
import type { Permission, Role } from '../auth/permissions.js';
import type { TenantAccessScope } from '../ports.js';

/**
 * Every route must declare how it may be accessed. There is no default: a route
 * without `config.access` makes the application refuse to start.
 */
export type RouteAccess =
  | { readonly kind: 'public' }
  | { readonly kind: 'authenticated' }
  | { readonly kind: 'tenant'; readonly permission: Permission };

export const access = {
  public: (): RouteAccess => ({ kind: 'public' }),
  authenticated: (): RouteAccess => ({ kind: 'authenticated' }),
  tenant: (permission: Permission): RouteAccess => ({ kind: 'tenant', permission }),
};

export interface Principal {
  readonly userId: UserId;
  readonly subject: string;
  readonly tenant?: { readonly tenantId: TenantId; readonly role: Role };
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

declare module 'fastify' {
  interface FastifyContextConfig {
    access?: RouteAccess;
  }
  interface FastifyRequest {
    principal: Principal | undefined;
  }
}
