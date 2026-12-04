import type { BrandModelFacts } from '@agency-os/onboarding/contract';
import type { AuditEventInput, RecordedAuditEvent } from '@agency-os/audit';
import type { AppError, JsonObject, Result, TenantId, UserId } from '@agency-os/kernel';
import type { OutboxEventId, OutboxEventInput } from '@agency-os/outbox';
import type { Actor, BrandId, EvidenceId, FindingId, PersonaId } from '../domain/common.js';
import type { Evidence, EvidenceSourceType } from '../domain/evidence.js';
import type { Finding, FindingKind } from '../domain/finding.js';
import type { CountRow, QueryRow } from '../domain/owned-audience.js';
import type { Persona, PersonaStatus } from '../domain/persona.js';
import type {
  PlannerExport,
  PlannerExportId,
  PlannerExportWithRows,
  PlannerRow,
  PlannerVolume,
} from '../domain/planner-export.js';
import type { CampaignDay, MetaDay, PersonaItem } from '../domain/persona-leads.js';

export interface BrandRef {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
}

/** Evidence of the transaction's tenant (RLS); written once, never changed. */
export interface EvidenceStore {
  insert(evidence: Evidence): Promise<void>;
  /** Newest observation first. */
  list(
    brandId: BrandId,
    query: { readonly sourceType?: EvidenceSourceType | undefined; readonly limit: number },
  ): Promise<Evidence[]>;
  byIds(brandId: BrandId, ids: readonly string[]): Promise<Evidence[]>;
  /** Rows per source type for the brand (types with rows only). */
  countBySourceType(
    brandId: BrandId,
  ): Promise<readonly { readonly sourceType: EvidenceSourceType; readonly count: number }[]>;
}

/** Findings and their evidence links; a finding's statement never changes. */
export interface FindingStore {
  /** Inserts the finding and its evidence links. */
  insert(finding: Finding): Promise<void>;
  /** Adds links that are not there yet; returns the finding with all its evidence ids. */
  addEvidence(finding: Finding, evidenceIds: readonly EvidenceId[]): Promise<Finding>;
  find(brandId: BrandId, id: FindingId): Promise<Finding | undefined>;
  /** Newest first. */
  list(
    brandId: BrandId,
    query: { readonly kind?: FindingKind | undefined; readonly limit: number },
  ): Promise<Finding[]>;
  byIds(brandId: BrandId, ids: readonly string[]): Promise<Finding[]>;
}

export interface PersonaStore {
  /** Inserts the persona and its finding links. */
  insert(persona: Persona): Promise<void>;
  /** Replaces the lifecycle columns; returns the row as stored. */
  update(persona: Persona): Promise<Persona>;
  find(brandId: BrandId, id: PersonaId, forUpdate: boolean): Promise<Persona | undefined>;
  /** Newest first. */
  list(
    brandId: BrandId,
    query: { readonly status?: PersonaStatus | undefined; readonly limit: number },
  ): Promise<Persona[]>;
  byIds(brandId: BrandId, ids: readonly string[]): Promise<Persona[]>;
  /** Confirmed personas across the tenant's brands (the weekly re-check). */
  confirmedForRecheck(limit: number): Promise<Persona[]>;
}

/** Persona confirmation (modules/approvals), inside the persona's own transaction. */
export interface PersonaGate {
  open(request: {
    readonly approvalId: string;
    readonly persona: Persona;
    readonly requestedBy: Actor;
    readonly summary: JsonObject;
  }): Promise<Result<void, AppError>>;
  decide(decision: {
    readonly approvalId: string;
    readonly decision: 'approve' | 'reject';
    readonly by: UserId;
    readonly note?: string | undefined;
  }): Promise<Result<void, AppError>>;
}

/** Keyword Planner exports (ADR 0045): an export changes only its status; its rows never. */
export interface PlannerExportStore {
  /** Inserts the export and all its rows. */
  insert(plannerExport: PlannerExportWithRows): Promise<void>;
  /** Replaces the status columns; returns the export as stored. */
  update(plannerExport: PlannerExport): Promise<PlannerExport>;
  find(
    brandId: BrandId,
    id: PlannerExportId,
    forUpdate: boolean,
  ): Promise<PlannerExport | undefined>;
  /** The export's rows by query. */
  rows(id: PlannerExportId): Promise<PlannerRow[]>;
  /** Newest first. */
  list(brandId: BrandId, limit: number): Promise<PlannerExport[]>;
  countPending(brandId: BrandId): Promise<number>;
  /**
   * The newest approved row of each query, from exports exported on or after `since` (one
   * query for all of them).
   */
  volumes(brandId: BrandId, queries: readonly string[], since: string): Promise<PlannerVolume[]>;
}

/** A person's decision on an export (modules/approvals), inside the export's own transaction. */
export interface PlannerExportGate {
  open(request: {
    readonly approvalId: string;
    readonly plannerExport: PlannerExport;
    readonly requestedBy: Actor;
    readonly summary: JsonObject;
  }): Promise<Result<void, AppError>>;
  decide(decision: {
    readonly approvalId: string;
    readonly decision: 'approve' | 'reject';
    readonly by: UserId;
    readonly note?: string | undefined;
  }): Promise<Result<void, AppError>>;
}

export interface InsightEffects {
  audit(event: Omit<AuditEventInput, 'tenantId'>): Promise<Result<RecordedAuditEvent, AppError>>;
  publish(event: Omit<OutboxEventInput, 'tenantId'>): Promise<Result<OutboxEventId, AppError>>;
}

export interface InsightTransaction {
  readonly evidence: EvidenceStore;
  readonly findings: FindingStore;
  readonly personas: PersonaStore;
  readonly gate: PersonaGate;
  readonly plannerExports: PlannerExportStore;
  readonly plannerGate: PlannerExportGate;
  readonly effects: InsightEffects;
}

export interface InsightScope {
  readonly tenantId: TenantId;
  readonly userId?: UserId;
}

export interface InsightUnitOfWork {
  run<T>(scope: InsightScope, work: (tx: InsightTransaction) => Promise<T>): Promise<T>;
}

/** What Brand Brain says about the brand (its public service, through the composition root). */
export interface BrandFacts {
  brandExists(ref: BrandRef): Promise<boolean>;
  /** How the brand sells (ADR 0049), or null when the tenant has no such brand. */
  brandModel(ref: BrandRef): Promise<BrandModelFacts | null>;
  /** The approved profile's service areas; empty without an approved profile. */
  serviceAreas(ref: BrandRef): Promise<readonly string[]>;
}

export interface DimensionRow {
  readonly value: string;
  readonly sessions: number;
  readonly keyEvents: number;
}

export interface CampaignRow {
  readonly campaignName: string;
  readonly impressions: number;
  readonly clicks: number;
  readonly leads: number;
  readonly spendMinor: number;
  readonly currency: string;
}

export interface BookingFacts {
  readonly total: number;
  /** Bookings per service name and per area name (not yet merged). */
  readonly services: readonly CountRow[];
  readonly areas: readonly CountRow[];
  /** One entry per booking: the customer id, or null when the booking names none. */
  readonly customerIds: readonly (string | null)[];
}

export interface IcpFacts {
  readonly industries: readonly string[];
  readonly sizeBands: readonly string[];
  readonly regions: readonly string[];
  readonly roles: readonly string[];
  readonly notes: string | null;
}

/**
 * The owned data this module summarises (ADR 0035 §2), read through the owning modules' public
 * APIs by the composition root: aggregates and ids only, never a person's details.
 */
export interface OwnedAudienceSource {
  searchQueries(
    ref: BrandRef,
    range: { readonly from: string; readonly to: string },
    limit: number,
  ): Promise<readonly QueryRow[]>;
  ga4Breakdown(
    ref: BrandRef,
    range: { readonly from: string; readonly to: string },
    limit: number,
  ): Promise<{
    readonly channels: readonly DimensionRow[];
    readonly devices: readonly DimensionRow[];
    readonly landingPages: readonly DimensionRow[];
  }>;
  metaCampaigns(
    ref: BrandRef,
    range: { readonly from: string; readonly to: string },
    limit: number,
  ): Promise<readonly CampaignRow[]>;
  /** Null when the brand has no booking data to read (no booking module set up for it). */
  bookings(
    ref: BrandRef,
    range: { readonly from: string; readonly to: string },
  ): Promise<BookingFacts | null>;
  /** Null when the brand has not configured its B2B ICP. */
  icp(ref: BrandRef): Promise<IcpFacts | null>;
}

/** What leads per persona reads: content items that name a persona, and attributed campaigns. */
export interface PersonaLeadSource {
  personaItems(
    ref: BrandRef,
    window: { readonly start: Date; readonly end: Date },
    limit: number,
  ): Promise<readonly PersonaItem[]>;
  contentCampaignDays(
    ref: BrandRef,
    range: { readonly from: string; readonly to: string },
    limit: number,
  ): Promise<readonly CampaignDay[]>;
  metaCampaignDays(
    ref: BrandRef,
    range: { readonly from: string; readonly to: string },
    limit: number,
  ): Promise<readonly MetaDay[]>;
}

/** Finds tenants with confirmed personas across tenants (the scheduler role). */
export interface InsightTenantDirectory {
  withConfirmedPersonas(page: {
    readonly after?: TenantId;
    readonly limit: number;
  }): Promise<readonly TenantId[]>;
}
