import type {
  BrandProfile,
  DocumentInput,
  DocumentKind,
  ErasureReason,
} from '@agency-os/brand-brain';
import type { MarketingMetric } from '@agency-os/analytics';
import type { AppError, JsonObject, Result, TenantId, UserId } from '@agency-os/kernel';
import type {
  Engine,
  Level,
  Owner,
  RequirementSource,
  RequirementStatus,
} from '@agency-os/onboarding';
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

export interface IdPage<T> {
  readonly items: readonly T[];
  /** Id of the last item when more follow; the route turns it into an opaque cursor. */
  readonly nextAfter?: string;
}

export interface BrandView {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
}

export interface BrandDocumentView {
  readonly id: string;
  readonly kind: DocumentKind;
  readonly title: string;
  readonly sourceUri?: string;
  readonly charCount: number;
  readonly chunkCount: number;
  readonly status: 'pending' | 'embedded' | 'failed';
  readonly embeddingModel?: string;
  readonly embeddedAt?: string;
  readonly failureReason?: string;
  readonly createdAt: string;
}

/** A page of one document's stored (already redacted) text, in chunk order. */
export interface DocumentTextView {
  readonly documentId: string;
  readonly kind: DocumentKind;
  readonly title: string;
  readonly sourceUri?: string;
  readonly totalChunks: number;
  readonly chunks: readonly { readonly ordinal: number; readonly content: string }[];
  /** Present when more chunks follow; pass it back as `fromChunk`. */
  readonly nextChunk?: number;
}

export interface SearchHitView {
  readonly documentId: string;
  readonly documentTitle: string;
  readonly documentKind: DocumentKind;
  readonly content: string;
  readonly score: number;
}

export interface ProfileSummaryView {
  readonly version: number;
  readonly status: 'draft' | 'approved' | 'superseded';
  readonly createdBy: { readonly type: 'user' | 'agent' | 'system'; readonly id: string };
  readonly approval?: { readonly by: string; readonly at: string };
  readonly createdAt: string;
}

export interface ProfileView extends ProfileSummaryView {
  readonly profile: BrandProfile;
}

export interface PageRequest {
  readonly limit: number;
  readonly after?: string;
}

export interface ProfileExtractionView {
  readonly id: string;
  readonly status: 'pending' | 'succeeded' | 'failed';
  readonly requestedBy: { readonly type: 'user' | 'agent' | 'system'; readonly id: string };
  readonly profileVersion?: number;
  readonly failureReason?: string;
  readonly completedAt?: string;
  readonly createdAt: string;
}

/** Brand Brain as the HTTP layer sees it: ids already validated as UUIDs, ISO dates out. */
export interface BrandBrainPort {
  listBrands(
    scope: TenantAccessScope,
    page: PageRequest,
  ): Promise<Result<IdPage<BrandView>, AppError>>;
  createBrand(scope: TenantAccessScope, name: string): Promise<Result<BrandView, AppError>>;
  getBrand(scope: TenantAccessScope, brandId: string): Promise<Result<BrandView, AppError>>;
  listDocuments(
    scope: TenantAccessScope,
    brandId: string,
    page: PageRequest,
  ): Promise<Result<IdPage<BrandDocumentView>, AppError>>;
  addDocument(
    scope: TenantAccessScope,
    brandId: string,
    document: DocumentInput,
  ): Promise<Result<{ readonly document: BrandDocumentView; readonly created: boolean }, AppError>>;
  eraseDocument(
    scope: TenantAccessScope,
    brandId: string,
    documentId: string,
    reason: ErasureReason,
  ): Promise<Result<void, AppError>>;
  readDocumentText(
    scope: TenantAccessScope,
    brandId: string,
    documentId: string,
    window: { readonly fromChunk: number; readonly maxChunks: number },
  ): Promise<Result<DocumentTextView, AppError>>;
  search(
    scope: TenantAccessScope,
    brandId: string,
    query: { readonly text: string; readonly limit: number },
  ): Promise<Result<readonly SearchHitView[], AppError>>;
  listProfiles(
    scope: TenantAccessScope,
    brandId: string,
  ): Promise<Result<readonly ProfileSummaryView[], AppError>>;
  saveProfileDraft(
    scope: TenantAccessScope,
    brandId: string,
    profile: unknown,
  ): Promise<Result<ProfileView, AppError>>;
  getProfile(
    scope: TenantAccessScope,
    brandId: string,
    version: number,
  ): Promise<Result<ProfileView, AppError>>;
  getApprovedProfile(
    scope: TenantAccessScope,
    brandId: string,
  ): Promise<Result<ProfileView, AppError>>;
  approveProfile(
    scope: TenantAccessScope,
    brandId: string,
    version: number,
  ): Promise<Result<ProfileView, AppError>>;
  requestProfileExtraction(
    scope: TenantAccessScope,
    brandId: string,
  ): Promise<
    Result<{ readonly extraction: ProfileExtractionView; readonly created: boolean }, AppError>
  >;
  getProfileExtraction(
    scope: TenantAccessScope,
    brandId: string,
    extractionId: string,
  ): Promise<Result<ProfileExtractionView, AppError>>;
}

/** A data connection as the API shows it (ADR 0028). No credentials, no provider data. */
export interface ConnectionViewDto {
  readonly id: string;
  readonly brandId: string;
  readonly provider: 'search_console' | 'ga4' | 'meta_ads';
  readonly externalAccount: string;
  readonly status: 'active' | 'paused' | 'needs_attention' | 'revoked';
  readonly historyStart: string;
  readonly syncedThrough?: string;
  readonly lastSyncedAt?: string;
  readonly lastError?: string;
  readonly createdAt: string;
}

/** One page-two search term in the SEO report (Sprint 7 item 5). */
export interface PageTwoKeywordDto {
  readonly query: string;
  readonly page: string;
  readonly clicks: number;
  readonly impressions: number;
  readonly ctr: number;
  readonly position: number;
  readonly potentialClicks: number;
}

export interface PageTwoReportDto {
  /** Absent when the brand has no synced Search Console data yet. */
  readonly window?: { readonly start: string; readonly end: string };
  readonly targetPosition: number;
  readonly items: readonly PageTwoKeywordDto[];
}

/** One day of a brand's Google Search and GA4 totals. */
export interface MarketingDayDto {
  readonly date: string;
  readonly searchClicks: number;
  readonly searchImpressions: number;
  readonly sessions: number;
  readonly engagedSessions: number;
  readonly keyEvents: number;
  readonly revenueMinor: number;
  readonly currency?: string;
}

/** One Meta Ads campaign on one day, for one of the brand's ad accounts. */
export interface MetaAdsCampaignDayDto {
  readonly date: string;
  readonly adAccount: string;
  readonly campaignId: string;
  readonly campaignName: string;
  readonly impressions: number;
  readonly clicks: number;
  readonly spendMinor: number;
  readonly currency: string;
  readonly leads: number;
  readonly purchases: number;
  readonly purchaseValueMinor: number;
}

/** One measure this week and last week. */
export interface WeekPairDto {
  readonly thisWeek: number;
  readonly lastWeek: number;
  /** Absent when last week was 0. */
  readonly changePct?: number;
}

/** The deterministic weekly summary of one brand (ADR 0033 §3); arrays as Fastify serialises. */
export interface WeeklySummaryDto {
  readonly week: { readonly start: string; readonly end: string };
  readonly previousWeek: { readonly start: string; readonly end: string };
  readonly averageWeeks: { readonly start: string; readonly end: string };
  readonly complete: boolean;
  metrics: {
    readonly metric: MarketingMetric;
    readonly currency?: string;
    readonly thisWeek: number;
    readonly lastWeek: number;
    readonly fourWeekAverage: number;
    readonly changeVsLastWeekPct?: number;
    readonly changeVsAveragePct?: number;
  }[];
  channels: {
    readonly channel: string;
    readonly currency: string;
    readonly sessions: WeekPairDto;
    readonly keyEvents: WeekPairDto;
    readonly revenueMinor: WeekPairDto;
  }[];
  campaigns: {
    readonly adAccount: string;
    readonly campaignId: string;
    readonly campaignName: string;
    readonly currency: string;
    readonly spendMinor: WeekPairDto;
    readonly leads: WeekPairDto;
    readonly purchases: WeekPairDto;
  }[];
  freshness: {
    readonly provider: 'search_console' | 'ga4' | 'meta_ads';
    readonly account: string;
    readonly status: 'active' | 'paused' | 'needs_attention' | 'revoked';
    readonly syncedThrough?: string;
    readonly lastSyncedAt?: string;
    readonly lagging: boolean;
  }[];
}

/** A day on which a brand metric broke from its baseline. */
export interface AnomalyDto {
  readonly id: string;
  readonly brandId: string;
  readonly metric: MarketingMetric;
  readonly date: string;
  readonly value: number;
  readonly expected: number;
  readonly deviationPct?: number;
  readonly zScore?: number;
  readonly baselineSize: number;
  readonly direction: 'up' | 'down';
  readonly severity: 'info' | 'warning' | 'critical';
  readonly currency?: string;
  readonly status: 'open' | 'acknowledged';
  readonly acknowledgedBy?: string;
  readonly acknowledgedAt?: string;
  readonly detectedAt: string;
}

export interface AnalyticsPort {
  listConnections(
    scope: TenantAccessScope,
    brandId: string,
  ): Promise<Result<readonly ConnectionViewDto[], AppError>>;
  addConnection(
    scope: TenantAccessScope,
    brandId: string,
    connection: {
      readonly provider: 'search_console' | 'ga4' | 'meta_ads';
      readonly externalAccount: string;
      /** Meta's System User token; sealed into the vault, never returned or logged. */
      readonly accessToken?: string | undefined;
    },
  ): Promise<Result<ConnectionViewDto, AppError>>;
  setConnectionStatus(
    scope: TenantAccessScope,
    brandId: string,
    connectionId: string,
    status: 'active' | 'paused',
  ): Promise<Result<ConnectionViewDto, AppError>>;
  pageTwoKeywords(
    scope: TenantAccessScope,
    brandId: string,
    options: { readonly days: number; readonly minImpressions: number; readonly limit: number },
  ): Promise<Result<PageTwoReportDto, AppError>>;
  marketingDaily(
    scope: TenantAccessScope,
    brandId: string,
    range: { readonly from: string; readonly to: string },
  ): Promise<Result<readonly MarketingDayDto[], AppError>>;
  metaAdsDaily(
    scope: TenantAccessScope,
    brandId: string,
    range: { readonly from: string; readonly to: string },
  ): Promise<Result<readonly MetaAdsCampaignDayDto[], AppError>>;
  weeklySummary(
    scope: TenantAccessScope,
    brandId: string,
    query: { readonly weekStart?: string | undefined },
  ): Promise<Result<WeeklySummaryDto, AppError>>;
  listAnomalies(
    scope: TenantAccessScope,
    brandId: string,
    query: {
      readonly status?: 'open' | 'acknowledged' | undefined;
      readonly limit: number;
      readonly after?: string;
    },
  ): Promise<Result<IdPage<AnomalyDto>, AppError>>;
  acknowledgeAnomaly(
    scope: TenantAccessScope,
    brandId: string,
    anomalyId: string,
  ): Promise<Result<AnomalyDto, AppError>>;
}

/** One data requirement in a brand's readiness report (ADR 0031). */
export interface ReadinessRequirementDto {
  readonly key: string;
  readonly engine: Engine;
  readonly label: string;
  readonly howToObtain: string;
  readonly level: Level;
  readonly source: RequirementSource;
  readonly status: RequirementStatus;
  readonly owner: Owner;
  readonly note?: string;
  readonly evidenceUrl?: string;
  readonly updatedAt?: string;
}

export interface ReadinessEngineDto {
  readonly engine: Engine;
  readonly label: string;
  readonly ready: boolean;
  readonly score: number;
  readonly openBlockers: readonly string[];
}

export interface ReadinessDto {
  readonly score: number;
  readonly engines: readonly ReadinessEngineDto[];
  readonly requirements: readonly ReadinessRequirementDto[];
}

export interface RequirementStatusChange {
  readonly status: RequirementStatus;
  readonly owner?: Owner | undefined;
  readonly note?: string | undefined;
  readonly evidenceUrl?: string | undefined;
}

export interface OnboardingPort {
  getReadiness(scope: TenantAccessScope, brandId: string): Promise<Result<ReadinessDto, AppError>>;
  setRequirementStatus(
    scope: TenantAccessScope,
    brandId: string,
    key: string,
    change: RequirementStatusChange,
  ): Promise<Result<ReadinessRequirementDto, AppError>>;
}

// ---- Booking (ADR 0032) -------------------------------------------------------------------

export type BookingStatusDto = 'requested' | 'confirmed' | 'completed' | 'cancelled' | 'no_show';
export type BookingChannelDto = 'console' | 'chat' | 'line' | 'web';
export type CancellationReasonDto =
  | 'customer_request'
  | 'customer_unreachable'
  | 'provider_unavailable'
  | 'emergency'
  | 'duplicate'
  | 'other';

export interface BookableServiceInput {
  readonly name: string;
  readonly durationMinutes: number;
  readonly bufferMinutes: number;
  readonly priceMinor: number;
  readonly currency: string;
  readonly audience: 'b2c' | 'b2b';
  readonly active: boolean;
}

export interface BookableServiceDto extends BookableServiceInput {
  readonly id: string;
  readonly createdAt: string;
}

export interface ProviderInputDto {
  readonly displayName: string;
  readonly active: boolean;
  readonly serviceIds: readonly string[];
}

export interface ProviderDto extends ProviderInputDto {
  readonly serviceIds: string[];
  readonly id: string;
  readonly createdAt: string;
}

export interface AreaInputDto {
  readonly name: string;
  readonly travelMinutes: number;
  readonly active: boolean;
}

export interface AreaDto extends AreaInputDto {
  readonly id: string;
  readonly createdAt: string;
}

export interface WeeklyWindowDto {
  readonly weekday: number;
  readonly startMinute: number;
  readonly endMinute: number;
}

export interface TimeOffDto {
  readonly id: string;
  readonly providerId: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly note?: string;
  readonly createdAt: string;
}

export interface BookingSettingsDto {
  readonly lateCancellationHours: number;
}

export interface FreeSlotDto {
  readonly providerId: string;
  readonly startsAt: string;
  readonly endsAt: string;
}

/** A booking as the API shows it: a customer id, never the customer's personal data. */
export interface BookingDto {
  readonly id: string;
  readonly serviceId: string;
  readonly providerId: string;
  readonly areaId: string;
  readonly customerId?: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly blockedFrom: string;
  readonly blockedUntil: string;
  readonly status: BookingStatusDto;
  readonly channel: BookingChannelDto;
  readonly notes?: string;
  readonly priceMinor: number;
  readonly currency: string;
  readonly cancellation?: {
    readonly reason: CancellationReasonDto;
    readonly at: string;
    readonly late: boolean;
  };
  readonly createdBy: { readonly type: 'user' | 'agent' | 'system'; readonly id: string };
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BookingCursorDto {
  readonly startsAt: Date;
  readonly id: string;
}

export interface CustomerInputDto {
  readonly name: string;
  readonly phone?: string | undefined;
  readonly lineId?: string | undefined;
  readonly address?: string | undefined;
}

/** Decrypted customer data: only for `booking.customer.read`, every read audited. */
export interface CustomerDto {
  readonly id: string;
  readonly name: string;
  readonly phone?: string;
  readonly lineId?: string;
  readonly address?: string;
  readonly createdAt: string;
}

/** Booking Engine as the HTTP layer sees it: ids already validated as UUIDs. */
export interface BookingPort {
  listServices(
    scope: TenantAccessScope,
    brandId: string,
  ): Promise<Result<readonly BookableServiceDto[], AppError>>;
  createService(
    scope: TenantAccessScope,
    brandId: string,
    input: BookableServiceInput,
  ): Promise<Result<BookableServiceDto, AppError>>;
  updateService(
    scope: TenantAccessScope,
    brandId: string,
    serviceId: string,
    input: BookableServiceInput,
  ): Promise<Result<BookableServiceDto, AppError>>;
  listProviders(
    scope: TenantAccessScope,
    brandId: string,
  ): Promise<Result<readonly ProviderDto[], AppError>>;
  createProvider(
    scope: TenantAccessScope,
    brandId: string,
    input: ProviderInputDto,
  ): Promise<Result<ProviderDto, AppError>>;
  updateProvider(
    scope: TenantAccessScope,
    brandId: string,
    providerId: string,
    input: ProviderInputDto,
  ): Promise<Result<ProviderDto, AppError>>;
  listAreas(
    scope: TenantAccessScope,
    brandId: string,
  ): Promise<Result<readonly AreaDto[], AppError>>;
  createArea(
    scope: TenantAccessScope,
    brandId: string,
    input: AreaInputDto,
  ): Promise<Result<AreaDto, AppError>>;
  updateArea(
    scope: TenantAccessScope,
    brandId: string,
    areaId: string,
    input: AreaInputDto,
  ): Promise<Result<AreaDto, AppError>>;
  getWeeklyHours(
    scope: TenantAccessScope,
    brandId: string,
    providerId: string,
  ): Promise<Result<readonly WeeklyWindowDto[], AppError>>;
  replaceWeeklyHours(
    scope: TenantAccessScope,
    brandId: string,
    providerId: string,
    windows: readonly WeeklyWindowDto[],
  ): Promise<Result<readonly WeeklyWindowDto[], AppError>>;
  listTimeOff(
    scope: TenantAccessScope,
    brandId: string,
    providerId: string,
  ): Promise<Result<readonly TimeOffDto[], AppError>>;
  addTimeOff(
    scope: TenantAccessScope,
    brandId: string,
    providerId: string,
    input: {
      readonly startsAt: string;
      readonly endsAt: string;
      readonly note?: string | undefined;
    },
  ): Promise<Result<TimeOffDto, AppError>>;
  removeTimeOff(
    scope: TenantAccessScope,
    brandId: string,
    providerId: string,
    timeOffId: string,
  ): Promise<Result<void, AppError>>;
  getSettings(
    scope: TenantAccessScope,
    brandId: string,
  ): Promise<Result<BookingSettingsDto, AppError>>;
  updateSettings(
    scope: TenantAccessScope,
    brandId: string,
    settings: BookingSettingsDto,
  ): Promise<Result<BookingSettingsDto, AppError>>;
  findAvailability(
    scope: TenantAccessScope,
    brandId: string,
    query: {
      readonly serviceId: string;
      readonly areaId: string;
      readonly from: string;
      readonly to: string;
      readonly providerId?: string | undefined;
    },
  ): Promise<Result<readonly FreeSlotDto[], AppError>>;
  listBookings(
    scope: TenantAccessScope,
    brandId: string,
    filter: {
      readonly from: string;
      readonly to: string;
      readonly statuses?: readonly BookingStatusDto[] | undefined;
      readonly providerId?: string | undefined;
    },
    page: { readonly limit: number; readonly after?: BookingCursorDto | undefined },
  ): Promise<
    Result<{ readonly items: readonly BookingDto[]; readonly next?: BookingCursorDto }, AppError>
  >;
  getBooking(
    scope: TenantAccessScope,
    brandId: string,
    bookingId: string,
  ): Promise<Result<BookingDto, AppError>>;
  requestBooking(
    scope: TenantAccessScope,
    brandId: string,
    request: {
      readonly serviceId: string;
      readonly areaId: string;
      readonly providerId: string;
      readonly startsAt: string;
      readonly channel: BookingChannelDto;
      readonly customerId?: string | undefined;
      readonly notes?: string | undefined;
    },
  ): Promise<Result<BookingDto, AppError>>;
  rescheduleBooking(
    scope: TenantAccessScope,
    brandId: string,
    bookingId: string,
    change: { readonly startsAt: string; readonly providerId?: string | undefined },
  ): Promise<Result<BookingDto, AppError>>;
  confirmBooking(
    scope: TenantAccessScope,
    brandId: string,
    bookingId: string,
    change: { readonly customerId?: string | undefined },
  ): Promise<Result<BookingDto, AppError>>;
  completeBooking(
    scope: TenantAccessScope,
    brandId: string,
    bookingId: string,
  ): Promise<Result<BookingDto, AppError>>;
  markNoShow(
    scope: TenantAccessScope,
    brandId: string,
    bookingId: string,
  ): Promise<Result<BookingDto, AppError>>;
  cancelBooking(
    scope: TenantAccessScope,
    brandId: string,
    bookingId: string,
    reason: CancellationReasonDto,
  ): Promise<Result<BookingDto, AppError>>;
  createCustomer(
    scope: TenantAccessScope,
    brandId: string,
    input: CustomerInputDto,
  ): Promise<Result<{ readonly id: string; readonly createdAt: string }, AppError>>;
  readCustomer(
    scope: TenantAccessScope,
    brandId: string,
    customerId: string,
  ): Promise<Result<CustomerDto, AppError>>;
  findCustomersByPhone(
    scope: TenantAccessScope,
    brandId: string,
    phone: string,
  ): Promise<Result<readonly CustomerDto[], AppError>>;
}
