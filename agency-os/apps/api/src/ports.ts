import type { TenantId, UserId } from '@agency-os/kernel';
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
