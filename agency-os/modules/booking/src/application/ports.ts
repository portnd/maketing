import type { AppError, JsonObject, Result, TenantId } from '@agency-os/kernel';
import type { Period } from '../domain/availability.js';
import type { BookingChannel, BookingStatus, CancellationReason } from '../domain/booking.js';
import type {
  AreaInput,
  Audience,
  ProviderInput,
  ServiceInput,
  TimeOffInput,
  WeeklyWindow,
} from '../domain/catalogue.js';
import type { CustomerDetails } from '../domain/customer.js';
import type {
  Actor,
  AreaId,
  BookingId,
  BrandId,
  CustomerId,
  ProviderId,
  ServiceId,
  TimeOffId,
} from '../domain/ids.js';
import type { ReminderKind } from '../domain/reminders.js';

/** Every booking use case acts inside one brand of one tenant. */
export interface BookingScope {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
}

export interface ServiceView {
  readonly id: ServiceId;
  readonly name: string;
  readonly durationMinutes: number;
  readonly bufferMinutes: number;
  readonly priceMinor: number;
  readonly currency: string;
  readonly audience: Audience;
  readonly active: boolean;
  readonly createdAt: Date;
}

export interface ProviderView {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly active: boolean;
  /** Sorted. */
  readonly serviceIds: readonly ServiceId[];
  readonly createdAt: Date;
}

export interface AreaView {
  readonly id: AreaId;
  readonly name: string;
  readonly travelMinutes: number;
  readonly active: boolean;
  readonly createdAt: Date;
}

export interface TimeOffView {
  readonly id: TimeOffId;
  readonly providerId: ProviderId;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly note: string | null;
  readonly createdAt: Date;
}

export interface SettingsView {
  readonly lateCancellationHours: number;
}

export interface Cancellation {
  readonly reason: CancellationReason;
  readonly at: Date;
  /** Inside the brand's late-cancellation window when it was cancelled. */
  readonly late: boolean;
}

/** A booking. Personal data stays with the customer record; here is only its id. */
export interface BookingView {
  readonly id: BookingId;
  readonly serviceId: ServiceId;
  readonly providerId: ProviderId;
  readonly areaId: AreaId;
  readonly customerId: CustomerId | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
  /** The provider's time the booking holds: travel, session, buffer, travel back. */
  readonly blocked: Period;
  readonly status: BookingStatus;
  readonly channel: BookingChannel;
  readonly notes: string | null;
  readonly priceMinor: number;
  readonly currency: string;
  readonly cancellation: Cancellation | null;
  readonly createdBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface NewBooking {
  readonly id: BookingId;
  readonly serviceId: ServiceId;
  readonly providerId: ProviderId;
  readonly areaId: AreaId;
  readonly customerId: CustomerId | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly blocked: Period;
  readonly channel: BookingChannel;
  readonly notes: string | null;
  readonly priceMinor: number;
  readonly currency: string;
  readonly createdBy: Actor;
  readonly createdAt: Date;
}

export interface BookingChange {
  readonly status?: BookingStatus;
  readonly providerId?: ProviderId;
  readonly startsAt?: Date;
  readonly endsAt?: Date;
  readonly blocked?: Period;
  readonly customerId?: CustomerId;
  readonly cancellation?: Cancellation;
}

export interface BookingFilter {
  readonly from: Date;
  readonly to: Date;
  readonly statuses?: readonly BookingStatus[];
  readonly providerId?: ProviderId;
}

export interface BookingCursor {
  readonly startsAt: Date;
  readonly id: BookingId;
}

export interface BusyPeriod {
  readonly providerId: ProviderId;
  readonly period: Period;
}

export interface ProviderWindow extends WeeklyWindow {
  readonly providerId: ProviderId;
}

/** Customer personal data as stored: sealed by {@link CustomerCipher}, never plain text. */
export interface SealedCustomer {
  readonly id: CustomerId;
  readonly keyId: string;
  readonly personalData: Uint8Array;
  readonly createdAt: Date;
}

export interface NewCustomer {
  readonly id: CustomerId;
  readonly keyId: string;
  readonly personalData: Uint8Array;
  readonly phoneLookup: Uint8Array | null;
  readonly lineIdLookup: Uint8Array | null;
  readonly createdBy: Actor;
  readonly createdAt: Date;
}

/** Catalogue rows of one brand. Inserts and updates return the stored row. */
export interface CatalogueStore {
  listServices(scope: BookingScope): Promise<readonly ServiceView[]>;
  getService(scope: BookingScope, id: ServiceId): Promise<ServiceView | undefined>;
  insertService(
    scope: BookingScope,
    id: ServiceId,
    input: ServiceInput,
    at: Date,
  ): Promise<ServiceView>;
  updateService(
    scope: BookingScope,
    id: ServiceId,
    input: ServiceInput,
  ): Promise<ServiceView | undefined>;
  listProviders(scope: BookingScope): Promise<readonly ProviderView[]>;
  getProvider(scope: BookingScope, id: ProviderId): Promise<ProviderView | undefined>;
  insertProvider(
    scope: BookingScope,
    id: ProviderId,
    input: ProviderInput,
    at: Date,
  ): Promise<ProviderView>;
  updateProvider(
    scope: BookingScope,
    id: ProviderId,
    input: ProviderInput,
  ): Promise<ProviderView | undefined>;
  listAreas(scope: BookingScope): Promise<readonly AreaView[]>;
  getArea(scope: BookingScope, id: AreaId): Promise<AreaView | undefined>;
  insertArea(scope: BookingScope, id: AreaId, input: AreaInput, at: Date): Promise<AreaView>;
  updateArea(scope: BookingScope, id: AreaId, input: AreaInput): Promise<AreaView | undefined>;
  getSettings(scope: BookingScope): Promise<SettingsView | undefined>;
  saveSettings(scope: BookingScope, id: string, settings: SettingsView): Promise<SettingsView>;
}

export interface ScheduleStore {
  listWeeklyHours(
    scope: BookingScope,
    providerIds: readonly ProviderId[],
  ): Promise<readonly ProviderWindow[]>;
  replaceWeeklyHours(
    scope: BookingScope,
    providerId: ProviderId,
    windows: readonly (WeeklyWindow & { readonly id: string })[],
  ): Promise<void>;
  /** Absences of these providers that overlap `within`, earliest first. */
  listTimeOff(
    scope: BookingScope,
    providerIds: readonly ProviderId[],
    within: Period,
  ): Promise<readonly TimeOffView[]>;
  insertTimeOff(
    scope: BookingScope,
    id: TimeOffId,
    providerId: ProviderId,
    input: TimeOffInput,
  ): Promise<TimeOffView>;
  deleteTimeOff(scope: BookingScope, providerId: ProviderId, id: TimeOffId): Promise<boolean>;
}

export interface BookingStore {
  insert(scope: BookingScope, booking: NewBooking): Promise<BookingView>;
  get(scope: BookingScope, id: BookingId): Promise<BookingView | undefined>;
  /** Locks the row for the rest of the transaction (SELECT … FOR UPDATE). */
  getForUpdate(scope: BookingScope, id: BookingId): Promise<BookingView | undefined>;
  update(scope: BookingScope, id: BookingId, change: BookingChange): Promise<BookingView>;
  /** Sessions starting in [from, to), by start then id, after the cursor. */
  list(
    scope: BookingScope,
    filter: BookingFilter,
    page: { readonly limit: number; readonly after?: BookingCursor },
  ): Promise<readonly BookingView[]>;
  /** Blocked periods of these providers' bookings that are not cancelled and overlap `within`. */
  listBusy(
    scope: BookingScope,
    providerIds: readonly ProviderId[],
    within: Period,
    excluding?: BookingId,
  ): Promise<readonly BusyPeriod[]>;
}

export interface CustomerStore {
  insert(scope: BookingScope, customer: NewCustomer): Promise<void>;
  get(scope: BookingScope, id: CustomerId): Promise<SealedCustomer | undefined>;
  exists(scope: BookingScope, id: CustomerId): Promise<boolean>;
  findByPhoneLookup(
    scope: BookingScope,
    lookup: Uint8Array,
    limit: number,
  ): Promise<readonly SealedCustomer[]>;
}

export interface ReminderStore {
  /** The booking if it is still confirmed for `startsAt`, locked for this transaction. */
  lockConfirmedBooking(
    tenantId: TenantId,
    bookingId: BookingId,
    startsAt: Date,
  ): Promise<{ readonly brandId: BrandId } | undefined>;
  /** Records the reminder once; false when it was already recorded. */
  recordReminder(
    tenantId: TenantId,
    reminder: {
      readonly id: string;
      readonly bookingId: BookingId;
      readonly kind: ReminderKind;
      readonly sessionStartsAt: Date;
      readonly dueAt: Date;
      readonly recordedAt: Date;
    },
  ): Promise<boolean>;
}

export interface AuditRecord {
  readonly occurredAt: Date;
  readonly actor: Actor;
  readonly action: string;
  readonly target: { readonly type: string; readonly id: string };
  /** Non-personal context only. */
  readonly metadata?: JsonObject;
}

export interface EventRecord {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: string;
  /** Ids only (ADR 0032 §6). */
  readonly payload: JsonObject;
  readonly occurredAt: Date;
}

/** Side effects that commit atomically with the change (audit log, transactional outbox). */
export interface BookingEffects {
  audit(record: AuditRecord): Promise<void>;
  publish(event: EventRecord): Promise<void>;
}

export interface BookingTransaction {
  readonly catalogue: CatalogueStore;
  readonly schedules: ScheduleStore;
  readonly bookings: BookingStore;
  readonly customers: CustomerStore;
  readonly reminders: ReminderStore;
  readonly effects: BookingEffects;
}

/**
 * Runs `work` in one database transaction under the tenant's RLS scope. Expected constraint
 * violations (a double booking, a duplicate name, an unknown reference) are thrown as
 * {@link AppError}s with their kernel code; anything else is a bug and propagates as is.
 */
export interface BookingUnitOfWork {
  run<T>(tenantId: TenantId, work: (tx: BookingTransaction) => Promise<T>): Promise<T>;
}

/** Finds confirmed sessions starting soon across tenants (the worker's system role). */
export interface ReminderScanner {
  listConfirmedStarting(
    within: Period,
    limit: number,
  ): Promise<
    readonly {
      readonly tenantId: TenantId;
      readonly bookingId: BookingId;
      readonly startsAt: Date;
    }[]
  >;
}

/** Binds sealed data to its owner, so a ciphertext copied to another row will not open. */
export interface CustomerBinding extends BookingScope {
  readonly customerId: CustomerId;
}

/**
 * Application-level encryption of customer personal data (ADR 0032 §5): AES-256-GCM under a
 * rotating data key, and keyed hashes (HMAC-SHA256) for lookup. Fails with CONFIG_INVALID when
 * the keys are not configured, so customer data is never stored unencrypted.
 */
export interface CustomerCipher {
  seal(
    details: CustomerDetails,
    binding: CustomerBinding,
  ): Result<{ readonly keyId: string; readonly ciphertext: Uint8Array }, AppError>;
  open(
    sealed: { readonly keyId: string; readonly ciphertext: Uint8Array },
    binding: CustomerBinding,
  ): Result<CustomerDetails, AppError>;
  lookup(
    kind: 'phone' | 'line_id',
    normalised: string,
    scope: BookingScope,
  ): Result<Uint8Array, AppError>;
}
