import type { AppError, JsonObject, Result, TenantId, UserId } from '@agency-os/kernel';
import type { Role } from './auth/permissions.js';

export interface UserRecord {
  readonly userId: UserId;
  readonly status: 'active' | 'disabled';
}

export interface MembershipView {
  readonly tenantId: TenantId;
  readonly tenantName: string;
  readonly role: Role;
}

/** Resolves authenticated identities and their tenant roles. */
export interface IdentityDirectory {
  findUserBySubject(subject: string): Promise<UserRecord | undefined>;
  findRole(userId: UserId, tenantId: TenantId): Promise<Role | undefined>;
  listMemberships(userId: UserId): Promise<MembershipView[]>;
}

export interface TenantAccessScope {
  readonly tenantId: TenantId;
  readonly userId: UserId;
}

export interface TenantView {
  readonly id: TenantId;
  readonly slug: string;
  readonly name: string;
  readonly status: 'active' | 'suspended' | 'offboarded';
}

export interface TenantReader {
  getTenant(scope: TenantAccessScope): Promise<TenantView | undefined>;
}

export interface AuditChainStatus {
  readonly verified: boolean;
  /** Decimal string: sequence numbers are 64-bit. */
  readonly lastVerifiedSeq: string;
  readonly brokenAtSeq?: string;
  readonly reason?: string;
}

export interface AuditVerifier {
  verify(scope: TenantAccessScope): Promise<AuditChainStatus>;
}

export interface ReadinessProbe {
  isReady(): Promise<boolean>;
}

export interface ApprovalView {
  readonly id: string;
  readonly kind: string;
  readonly subject: { readonly type: string; readonly id: string };
  readonly status: 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled';
  readonly requestedBy: { readonly type: 'user' | 'agent' | 'system'; readonly id: string };
  readonly payload: JsonObject;
  readonly expiresAt?: string;
  readonly decision?: { readonly by: string; readonly at: string; readonly note?: string };
  readonly createdAt: string;
}

export interface ApprovalCursor {
  readonly createdAt: Date;
  readonly id: string;
}

export interface ApprovalsPort {
  listPending(
    scope: TenantAccessScope,
    page: { readonly limit: number; readonly after?: ApprovalCursor },
  ): Promise<{ readonly items: readonly ApprovalView[]; readonly next?: ApprovalCursor }>;
  decide(
    scope: TenantAccessScope,
    command: {
      readonly approvalId: string;
      readonly decision: 'approve' | 'reject';
      readonly note?: string;
    },
  ): Promise<Result<ApprovalView, AppError>>;
}
