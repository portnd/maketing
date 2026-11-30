import { createLogger, type Logger } from '@agency-os/observability';
import { SequentialIdGenerator } from '@agency-os/testing';
import { AppError, err, ok, type TenantId, type UserId } from '@agency-os/kernel';
import { Writable } from 'node:stream';
import type { Role } from '../src/auth/permissions.js';
import { createJwtVerifier } from '../src/auth/token-verifier.js';
import { buildApp, type ApiDependencies, type ApiServer } from '../src/http/app.js';
import type {
  ApprovalsPort,
  ApprovalView,
  AuditChainStatus,
  MembershipView,
  TenantView,
  UserRecord,
} from '../src/ports.js';
import { AUDIENCE, createTestIssuer, ISSUER, NOW, type TestIssuer } from './tokens.js';

export const TENANT_A = '00000000-0000-7000-8000-00000000000a' as TenantId;
export const TENANT_B = '00000000-0000-7000-8000-00000000000b' as TenantId;
export const ALICE = '00000000-0000-7000-8000-0000000000a1' as UserId;
export const DISABLED_USER = '00000000-0000-7000-8000-0000000000d1' as UserId;
export const APPROVAL_1 = '00000000-0000-7000-8000-0000000000e1';

export function pendingApproval(id = APPROVAL_1): ApprovalView {
  return {
    id,
    kind: 'content.publish',
    subject: { type: 'content_item', id: 'post-42' },
    status: 'pending',
    requestedBy: { type: 'agent', id: 'content-agent' },
    payload: { caption: 'Sound bath for your team' },
    createdAt: '2026-12-01T03:00:00.000Z',
  };
}

/** In-memory approvals: decide() works once per id, like the real module. */
export function fakeApprovals(world: { approvals: Map<string, ApprovalView> }): ApprovalsPort & {
  lastPage?: { limit: number; after?: { createdAt: Date; id: string } };
} {
  const port: ApprovalsPort & {
    lastPage?: { limit: number; after?: { createdAt: Date; id: string } };
  } = {
    listPending(_scope, page) {
      port.lastPage = page;
      const items = [...world.approvals.values()].filter((a) => a.status === 'pending');
      const firstPage = items.slice(0, page.limit);
      const last = firstPage.at(-1);
      return Promise.resolve(
        items.length > page.limit && last
          ? { items: firstPage, next: { createdAt: new Date(last.createdAt), id: last.id } }
          : { items: firstPage },
      );
    },
    decide(scope, command) {
      const current = world.approvals.get(command.approvalId);
      if (!current) return Promise.resolve(err(new AppError('NOT_FOUND', 'missing')));
      if (current.status !== 'pending') {
        return Promise.resolve(err(new AppError('CONFLICT', `already ${current.status}`)));
      }
      const decided: ApprovalView = {
        ...current,
        status: command.decision === 'approve' ? 'approved' : 'rejected',
        decision: {
          by: scope.userId,
          at: '2026-12-01T04:00:00.000Z',
          ...(command.note !== undefined && { note: command.note }),
        },
      };
      world.approvals.set(command.approvalId, decided);
      return Promise.resolve(ok(decided));
    },
  };
  return port;
}

export interface FakeWorld {
  users: Map<string, UserRecord>;
  roles: Map<string, Role>;
  tenants: Map<string, TenantView>;
  memberships: MembershipView[];
  audit: AuditChainStatus;
  ready: boolean;
  failIdentity: boolean;
  failRoleLookup: boolean;
  approvals: Map<string, ApprovalView>;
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
    approvals: new Map([[APPROVAL_1, pendingApproval()]]),
  };
}

export interface TestApi {
  app: ApiServer;
  approvalsPort: ReturnType<typeof fakeApprovals>;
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

  const approvalsPort = fakeApprovals(world);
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
    approvals: approvalsPort,
    readiness: { isReady: () => Promise.resolve(world.ready) },
    rateLimit: overrides.rateLimit ?? { max: 1_000, timeWindowMs: 60_000 },
    trustProxy: false,
  });

  return {
    app,
    approvalsPort,
    issuer,
    world,
    logs,
    tokenFor: (subject) => issuer.sign({ sub: subject }),
  };
}
