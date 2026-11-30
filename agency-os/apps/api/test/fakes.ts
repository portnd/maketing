import { createLogger, type Logger } from '@agency-os/observability';
import { SequentialIdGenerator } from '@agency-os/testing';
import type { TenantId, UserId } from '@agency-os/kernel';
import { Writable } from 'node:stream';
import type { Role } from '../src/auth/permissions.js';
import { createJwtVerifier } from '../src/auth/token-verifier.js';
import { buildApp, type ApiDependencies, type ApiServer } from '../src/http/app.js';
import type { AuditChainStatus, MembershipView, TenantView, UserRecord } from '../src/ports.js';
import { AUDIENCE, createTestIssuer, ISSUER, NOW, type TestIssuer } from './tokens.js';

export const TENANT_A = '00000000-0000-7000-8000-00000000000a' as TenantId;
export const TENANT_B = '00000000-0000-7000-8000-00000000000b' as TenantId;
export const ALICE = '00000000-0000-7000-8000-0000000000a1' as UserId;
export const DISABLED_USER = '00000000-0000-7000-8000-0000000000d1' as UserId;

export interface FakeWorld {
  users: Map<string, UserRecord>;
  roles: Map<string, Role>;
  tenants: Map<string, TenantView>;
  memberships: MembershipView[];
  audit: AuditChainStatus;
  ready: boolean;
  failIdentity: boolean;
  failRoleLookup: boolean;
}

export function defaultWorld(): FakeWorld {
  return {
    users: new Map([
      ['idp|alice', { userId: ALICE, status: 'active' }],
      ['idp|disabled', { userId: DISABLED_USER, status: 'disabled' }],
    ]),
    roles: new Map([[`${ALICE}:${TENANT_A}`, 'strategist']]),
    tenants: new Map([
      [TENANT_A, { id: TENANT_A, slug: 'sound-healing', name: 'Sound Healing', status: 'active' }],
    ]),
    memberships: [{ tenantId: TENANT_A, tenantName: 'Sound Healing', role: 'strategist' }],
    audit: { verified: true, lastVerifiedSeq: '42' },
    ready: true,
    failIdentity: false,
    failRoleLookup: false,
  };
}

export interface TestApi {
  app: ApiServer;
  issuer: TestIssuer;
  world: FakeWorld;
  logs: Record<string, unknown>[];
  tokenFor(subject: string): Promise<string>;
}

export async function createTestApi(
  overrides: Partial<Pick<ApiDependencies, 'rateLimit' | 'tokenVerifier'>> = {},
): Promise<TestApi> {
  const issuer = await createTestIssuer();
  const world = defaultWorld();
  const logs: Record<string, unknown>[] = [];
  const logger: Logger = createLogger({
    service: 'api-test',
    level: 'info',
    environment: 'test',
    destination: new Writable({
      write(chunk: Buffer, _encoding, callback) {
        logs.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
        callback();
      },
    }),
  });

  const app = await buildApp({
    logger,
    version: '1.0.0-test',
    ids: new SequentialIdGenerator(),
    tokenVerifier:
      overrides.tokenVerifier ??
      createJwtVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        keys: issuer.keys,
        clock: { now: () => NOW },
      }),
    identity: {
      findUserBySubject: (subject) =>
        world.failIdentity
          ? Promise.reject(new Error('db exploded: password=hunter2'))
          : Promise.resolve(world.users.get(subject)),
      findRole: (userId, tenantId) =>
        world.failRoleLookup
          ? Promise.reject(new Error('directory down'))
          : Promise.resolve(world.roles.get(`${userId}:${tenantId}`)),
      listMemberships: () => Promise.resolve(world.memberships),
    },
    tenants: { getTenant: ({ tenantId }) => Promise.resolve(world.tenants.get(tenantId)) },
    audit: { verify: () => Promise.resolve(world.audit) },
    readiness: { isReady: () => Promise.resolve(world.ready) },
    rateLimit: overrides.rateLimit ?? { max: 1_000, timeWindowMs: 60_000 },
    trustProxy: false,
  });

  return { app, issuer, world, logs, tokenFor: (subject) => issuer.sign({ sub: subject }) };
}
