import { appendAuditEvent } from '@agency-os/audit';
import { withAccessScope, type Database, type ScopedTransaction } from '@agency-os/db';
import { AppError, type IdGenerator, type TenantId } from '@agency-os/kernel';
import { enqueueOutboxEvent } from '@agency-os/outbox';
import { sql } from 'kysely';
import type {
  AreaView,
  BookingEffects,
  BookingScope,
  BookingStore,
  BookingTransaction,
  BookingUnitOfWork,
  BookingView,
  CatalogueStore,
  CustomerStore,
  ProviderView,
  ReminderScanner,
  ReminderStore,
  ScheduleStore,
  ServiceView,
  TimeOffView,
} from '../application/ports.js';
import type { Period } from '../domain/availability.js';
import {
  BOOKING_CHANNELS,
  BOOKING_STATUSES,
  CANCELLATION_REASONS,
  type BookingChannel,
  type BookingStatus,
  type CancellationReason,
} from '../domain/booking.js';
import { AUDIENCES, invalid, type Audience } from '../domain/catalogue.js';
import type {
  AreaId,
  BookingId,
  BrandId,
  CustomerId,
  ProviderId,
  ServiceId,
  TimeOffId,
} from '../domain/ids.js';

/** A value the schema's CHECK constraints guarantee; anything else is a bug worth failing on. */
function narrow<T extends string>(allowed: readonly T[], value: string, what: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`Unexpected ${what} value from the database`);
  }
  return value as T;
}

const ACTOR_TYPES = ['user', 'agent', 'system'] as const;

const range = (period: Period) =>
  sql<string>`tstzrange(${period.start.toISOString()}::timestamptz, ${period.end.toISOString()}::timestamptz, '[)')`;

// ---- Database refusals the use cases expect -------------------------------------------------

function sqlError(error: unknown): { code?: string; constraint?: string } {
  if (typeof error !== 'object' || error === null) return {};
  return {
    ...('code' in error && { code: String(error.code) }),
    ...('constraint' in error && { constraint: String(error.constraint) }),
  };
}

/** Maps the constraint violations a use case can run into to kernel errors; undefined otherwise. */
export function translateDatabaseError(error: unknown): AppError | undefined {
  const { code, constraint = '' } = sqlError(error);
  if (code === '40P01' || (code === '23P01' && constraint === 'bookings_no_overlap')) {
    return new AppError('CONFLICT', 'The provider is already booked at that time', {
      details: { field: 'startsAt', reason: 'busy' },
    });
  }
  if (code === '23505' && constraint.endsWith('_name_key')) {
    return new AppError('CONFLICT', 'That name is already used in this brand', {
      details: { field: constraint.startsWith('providers') ? 'displayName' : 'name' },
    });
  }
  if (code === '23503') {
    if (constraint.endsWith('_brand_fk')) return new AppError('NOT_FOUND', 'Brand not found');
    if (constraint === 'provider_services_service_fk') {
      return invalid('serviceIds', 'Unknown service for this brand');
    }
  }
  return undefined;
}

// ---- Rows -------------------------------------------------------------------------------------

const SERVICE_COLUMNS = [
  'id',
  'name',
  'duration_minutes',
  'buffer_minutes',
  'price_minor',
  'currency',
  'audience',
  'active',
  'created_at',
] as const;

function toService(row: {
  id: string;
  name: string;
  duration_minutes: string;
  buffer_minutes: string;
  price_minor: string;
  currency: string;
  audience: string;
  active: boolean;
  created_at: Date;
}): ServiceView {
  return {
    id: row.id as ServiceId,
    name: row.name,
    durationMinutes: Number(row.duration_minutes),
    bufferMinutes: Number(row.buffer_minutes),
    priceMinor: Number(row.price_minor),
    currency: row.currency,
    audience: narrow<Audience>(AUDIENCES, row.audience, 'audience'),
    active: row.active,
    createdAt: row.created_at,
  };
}

const AREA_COLUMNS = ['id', 'name', 'travel_minutes', 'active', 'created_at'] as const;

function toArea(row: {
  id: string;
  name: string;
  travel_minutes: string;
  active: boolean;
  created_at: Date;
}): AreaView {
  return {
    id: row.id as AreaId,
    name: row.name,
    travelMinutes: Number(row.travel_minutes),
    active: row.active,
    createdAt: row.created_at,
  };
}

const TIME_OFF_COLUMNS = [
  'id',
  'provider_id',
  sql<Date>`lower(period)`.as('starts_at'),
  sql<Date>`upper(period)`.as('ends_at'),
  'note',
  'created_at',
] as const;

function toTimeOff(row: {
  id: string;
  provider_id: string;
  starts_at: Date;
  ends_at: Date;
  note: string | null;
  created_at: Date;
}): TimeOffView {
  return {
    id: row.id as TimeOffId,
    providerId: row.provider_id as ProviderId,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    note: row.note,
    createdAt: row.created_at,
  };
}

const BOOKING_COLUMNS = [
  'id',
  'service_id',
  'provider_id',
  'area_id',
  'customer_id',
  'starts_at',
  'ends_at',
  sql<Date>`lower(blocked)`.as('blocked_start'),
  sql<Date>`upper(blocked)`.as('blocked_end'),
  'status',
  'channel',
  'notes',
  'price_minor',
  'currency',
  'cancellation_reason',
  'cancelled_at',
  'late_cancellation',
  'created_by_type',
  'created_by_id',
  'created_at',
  'updated_at',
] as const;

interface BookingRow {
  id: string;
  service_id: string;
  provider_id: string;
  area_id: string;
  customer_id: string | null;
  starts_at: Date;
  ends_at: Date;
  blocked_start: Date;
  blocked_end: Date;
  status: string;
  channel: string;
  notes: string | null;
  price_minor: string;
  currency: string;
  cancellation_reason: string | null;
  cancelled_at: Date | null;
  late_cancellation: boolean | null;
  created_by_type: string;
  created_by_id: string;
  created_at: Date;
  updated_at: Date;
}

function toBooking(row: BookingRow): BookingView {
  return {
    id: row.id as BookingId,
    serviceId: row.service_id as ServiceId,
    providerId: row.provider_id as ProviderId,
    areaId: row.area_id as AreaId,
    customerId: row.customer_id as CustomerId | null,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    blocked: { start: row.blocked_start, end: row.blocked_end },
    status: narrow<BookingStatus>(BOOKING_STATUSES, row.status, 'booking status'),
    channel: narrow<BookingChannel>(BOOKING_CHANNELS, row.channel, 'booking channel'),
    notes: row.notes,
    priceMinor: Number(row.price_minor),
    currency: row.currency,
    cancellation:
      row.cancellation_reason !== null &&
      row.cancelled_at !== null &&
      row.late_cancellation !== null
        ? {
            reason: narrow<CancellationReason>(
              CANCELLATION_REASONS,
              row.cancellation_reason,
              'cancellation reason',
            ),
            at: row.cancelled_at,
            late: row.late_cancellation,
          }
        : null,
    createdBy: {
      type: narrow(ACTOR_TYPES, row.created_by_type, 'actor type'),
      id: row.created_by_id,
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ---- Stores -----------------------------------------------------------------------------------

function catalogueStore(trx: ScopedTransaction): CatalogueStore {
  const ofBrand = (scope: BookingScope) => ({ tenant_id: scope.tenantId, brand_id: scope.brandId });

  async function serviceIdsOf(
    scope: BookingScope,
    providerIds: readonly string[],
  ): Promise<ReadonlyMap<string, ServiceId[]>> {
    const byProvider = new Map<string, ServiceId[]>();
    if (providerIds.length === 0) return byProvider;
    const rows = await trx
      .selectFrom('booking.provider_services')
      .select(['provider_id', 'service_id'])
      .where('tenant_id', '=', scope.tenantId)
      .where('brand_id', '=', scope.brandId)
      .where('provider_id', 'in', providerIds)
      .orderBy('service_id')
      .execute();
    for (const row of rows) {
      const list = byProvider.get(row.provider_id) ?? [];
      list.push(row.service_id as ServiceId);
      byProvider.set(row.provider_id, list);
    }
    return byProvider;
  }

  async function setServices(
    scope: BookingScope,
    providerId: ProviderId,
    serviceIds: readonly string[],
  ): Promise<void> {
    await trx
      .deleteFrom('booking.provider_services')
      .where('tenant_id', '=', scope.tenantId)
      .where('provider_id', '=', providerId)
      .execute();
    if (serviceIds.length === 0) return;
    await trx
      .insertInto('booking.provider_services')
      .values(
        serviceIds.map((serviceId) => ({
          ...ofBrand(scope),
          provider_id: providerId,
          service_id: serviceId,
        })),
      )
      .execute();
  }

  async function providers(scope: BookingScope, id?: ProviderId): Promise<ProviderView[]> {
    let query = trx
      .selectFrom('booking.providers')
      .select(['id', 'display_name', 'active', 'created_at'])
      .where('tenant_id', '=', scope.tenantId)
      .where('brand_id', '=', scope.brandId);
    if (id !== undefined) query = query.where('id', '=', id);
    const rows = await query.orderBy('id').execute();
    const services = await serviceIdsOf(
      scope,
      rows.map((row) => row.id),
    );
    return rows.map((row) => ({
      id: row.id as ProviderId,
      displayName: row.display_name,
      active: row.active,
      serviceIds: services.get(row.id) ?? [],
      createdAt: row.created_at,
    }));
  }

  const serviceValues = (input: Parameters<CatalogueStore['insertService']>[2]) => ({
    name: input.name,
    duration_minutes: input.durationMinutes,
    buffer_minutes: input.bufferMinutes,
    price_minor: input.priceMinor,
    currency: input.currency,
    audience: input.audience,
    active: input.active,
  });

  return {
    async listServices(scope) {
      const rows = await trx
        .selectFrom('booking.services')
        .select(SERVICE_COLUMNS)
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .orderBy('id')
        .execute();
      return rows.map(toService);
    },

    async getService(scope, id) {
      const row = await trx
        .selectFrom('booking.services')
        .select(SERVICE_COLUMNS)
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .where('id', '=', id)
        .executeTakeFirst();
      return row === undefined ? undefined : toService(row);
    },

    async insertService(scope, id, input, at) {
      const row = await trx
        .insertInto('booking.services')
        .values({ id, ...ofBrand(scope), ...serviceValues(input), created_at: at, updated_at: at })
        .returning(SERVICE_COLUMNS)
        .executeTakeFirstOrThrow();
      return toService(row);
    },

    async updateService(scope, id, input) {
      const row = await trx
        .updateTable('booking.services')
        .set(serviceValues(input))
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .where('id', '=', id)
        .returning(SERVICE_COLUMNS)
        .executeTakeFirst();
      return row === undefined ? undefined : toService(row);
    },

    listProviders: (scope) => providers(scope),

    async getProvider(scope, id) {
      const [found] = await providers(scope, id);
      return found;
    },

    async insertProvider(scope, id, input, at) {
      await trx
        .insertInto('booking.providers')
        .values({
          id,
          ...ofBrand(scope),
          display_name: input.displayName,
          active: input.active,
          created_at: at,
          updated_at: at,
        })
        .execute();
      await setServices(scope, id, input.serviceIds);
      return {
        id,
        displayName: input.displayName,
        active: input.active,
        serviceIds: input.serviceIds as ServiceId[],
        createdAt: at,
      };
    },

    async updateProvider(scope, id, input) {
      const row = await trx
        .updateTable('booking.providers')
        .set({ display_name: input.displayName, active: input.active })
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .where('id', '=', id)
        .returning(['id', 'created_at'])
        .executeTakeFirst();
      if (row === undefined) return undefined;
      await setServices(scope, id, input.serviceIds);
      return {
        id,
        displayName: input.displayName,
        active: input.active,
        serviceIds: input.serviceIds as ServiceId[],
        createdAt: row.created_at,
      };
    },

    async listAreas(scope) {
      const rows = await trx
        .selectFrom('booking.areas')
        .select(AREA_COLUMNS)
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .orderBy('id')
        .execute();
      return rows.map(toArea);
    },

    async getArea(scope, id) {
      const row = await trx
        .selectFrom('booking.areas')
        .select(AREA_COLUMNS)
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .where('id', '=', id)
        .executeTakeFirst();
      return row === undefined ? undefined : toArea(row);
    },

    async insertArea(scope, id, input, at) {
      const row = await trx
        .insertInto('booking.areas')
        .values({
          id,
          ...ofBrand(scope),
          name: input.name,
          travel_minutes: input.travelMinutes,
          active: input.active,
          created_at: at,
          updated_at: at,
        })
        .returning(AREA_COLUMNS)
        .executeTakeFirstOrThrow();
      return toArea(row);
    },

    async updateArea(scope, id, input) {
      const row = await trx
        .updateTable('booking.areas')
        .set({ name: input.name, travel_minutes: input.travelMinutes, active: input.active })
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .where('id', '=', id)
        .returning(AREA_COLUMNS)
        .executeTakeFirst();
      return row === undefined ? undefined : toArea(row);
    },

    async getSettings(scope) {
      const row = await trx
        .selectFrom('booking.settings')
        .select('late_cancellation_hours')
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .executeTakeFirst();
      return row === undefined
        ? undefined
        : { lateCancellationHours: Number(row.late_cancellation_hours) };
    },

    async saveSettings(scope, id, settings) {
      const row = await trx
        .insertInto('booking.settings')
        .values({ id, ...ofBrand(scope), late_cancellation_hours: settings.lateCancellationHours })
        .onConflict((conflict) =>
          conflict.constraint('settings_brand_key').doUpdateSet({
            late_cancellation_hours: settings.lateCancellationHours,
          }),
        )
        .returning('late_cancellation_hours')
        .executeTakeFirstOrThrow();
      return { lateCancellationHours: Number(row.late_cancellation_hours) };
    },
  };
}

function scheduleStore(trx: ScopedTransaction): ScheduleStore {
  return {
    async listWeeklyHours(scope, providerIds) {
      if (providerIds.length === 0) return [];
      const rows = await trx
        .selectFrom('booking.weekly_hours')
        .select(['provider_id', 'weekday', 'start_minute', 'end_minute'])
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .where('provider_id', 'in', providerIds)
        .orderBy('provider_id')
        .orderBy('weekday')
        .orderBy('start_minute')
        .execute();
      return rows.map((row) => ({
        providerId: row.provider_id as ProviderId,
        weekday: Number(row.weekday),
        startMinute: Number(row.start_minute),
        endMinute: Number(row.end_minute),
      }));
    },

    async replaceWeeklyHours(scope, providerId, windows) {
      await trx
        .deleteFrom('booking.weekly_hours')
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .where('provider_id', '=', providerId)
        .execute();
      if (windows.length === 0) return;
      await trx
        .insertInto('booking.weekly_hours')
        .values(
          windows.map((window) => ({
            id: window.id,
            tenant_id: scope.tenantId,
            brand_id: scope.brandId,
            provider_id: providerId,
            weekday: window.weekday,
            start_minute: window.startMinute,
            end_minute: window.endMinute,
          })),
        )
        .execute();
    },

    async listTimeOff(scope, providerIds, within) {
      if (providerIds.length === 0) return [];
      const rows = await trx
        .selectFrom('booking.time_off')
        .select(TIME_OFF_COLUMNS)
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .where('provider_id', 'in', providerIds)
        .where(sql<boolean>`period && ${range(within)}`)
        .orderBy(sql`lower(period)`)
        .orderBy('id')
        .execute();
      return rows.map(toTimeOff);
    },

    async insertTimeOff(scope, id, providerId, input) {
      const row = await trx
        .insertInto('booking.time_off')
        .values({
          id,
          tenant_id: scope.tenantId,
          brand_id: scope.brandId,
          provider_id: providerId,
          period: range({ start: input.startsAt, end: input.endsAt }),
          note: input.note ?? null,
        })
        .returning(TIME_OFF_COLUMNS)
        .executeTakeFirstOrThrow();
      return toTimeOff(row);
    },

    async deleteTimeOff(scope, providerId, id) {
      const result = await trx
        .deleteFrom('booking.time_off')
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .where('provider_id', '=', providerId)
        .where('id', '=', id)
        .executeTakeFirst();
      return result.numDeletedRows > 0n;
    },
  };
}

function bookingStore(trx: ScopedTransaction): BookingStore {
  const select = (scope: BookingScope) =>
    trx
      .selectFrom('booking.bookings')
      .select(BOOKING_COLUMNS)
      .where('tenant_id', '=', scope.tenantId)
      .where('brand_id', '=', scope.brandId);

  return {
    async insert(scope, booking) {
      const row = await trx
        .insertInto('booking.bookings')
        .values({
          id: booking.id,
          tenant_id: scope.tenantId,
          brand_id: scope.brandId,
          service_id: booking.serviceId,
          provider_id: booking.providerId,
          area_id: booking.areaId,
          customer_id: booking.customerId,
          starts_at: booking.startsAt,
          ends_at: booking.endsAt,
          blocked: range(booking.blocked),
          status: 'requested',
          channel: booking.channel,
          notes: booking.notes,
          price_minor: booking.priceMinor,
          currency: booking.currency,
          created_by_type: booking.createdBy.type,
          created_by_id: booking.createdBy.id,
          created_at: booking.createdAt,
          updated_at: booking.createdAt,
        })
        .returning(BOOKING_COLUMNS)
        .executeTakeFirstOrThrow();
      return toBooking(row);
    },

    async get(scope, id) {
      const row = await select(scope).where('id', '=', id).executeTakeFirst();
      return row === undefined ? undefined : toBooking(row);
    },

    async getForUpdate(scope, id) {
      const row = await select(scope).where('id', '=', id).forUpdate().executeTakeFirst();
      return row === undefined ? undefined : toBooking(row);
    },

    async update(scope, id, change) {
      const row = await trx
        .updateTable('booking.bookings')
        .set({
          ...(change.status !== undefined && { status: change.status }),
          ...(change.providerId !== undefined && { provider_id: change.providerId }),
          ...(change.startsAt !== undefined && { starts_at: change.startsAt }),
          ...(change.endsAt !== undefined && { ends_at: change.endsAt }),
          ...(change.blocked !== undefined && { blocked: range(change.blocked) }),
          ...(change.customerId !== undefined && { customer_id: change.customerId }),
          ...(change.cancellation !== undefined && {
            cancellation_reason: change.cancellation.reason,
            cancelled_at: change.cancellation.at,
            late_cancellation: change.cancellation.late,
          }),
        })
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .where('id', '=', id)
        .returning(BOOKING_COLUMNS)
        .executeTakeFirstOrThrow();
      return toBooking(row);
    },

    async list(scope, filter, page) {
      let query = select(scope)
        .where('starts_at', '>=', filter.from)
        .where('starts_at', '<', filter.to);
      if (filter.statuses !== undefined && filter.statuses.length > 0) {
        query = query.where('status', 'in', filter.statuses);
      }
      if (filter.providerId !== undefined)
        query = query.where('provider_id', '=', filter.providerId);
      if (page.after !== undefined) {
        const after = page.after;
        query = query.where((eb) =>
          eb(eb.refTuple('starts_at', 'id'), '>', eb.tuple(after.startsAt, after.id)),
        );
      }
      const rows = await query.orderBy('starts_at').orderBy('id').limit(page.limit).execute();
      return rows.map(toBooking);
    },

    async listBusy(scope, providerIds, within, excluding) {
      if (providerIds.length === 0) return [];
      let query = trx
        .selectFrom('booking.bookings')
        .select([
          'provider_id',
          sql<Date>`lower(blocked)`.as('blocked_start'),
          sql<Date>`upper(blocked)`.as('blocked_end'),
        ])
        .where('tenant_id', '=', scope.tenantId)
        .where('provider_id', 'in', providerIds)
        .where('status', '<>', 'cancelled')
        .where(sql<boolean>`blocked && ${range(within)}`);
      if (excluding !== undefined) query = query.where('id', '<>', excluding);
      const rows = await query.execute();
      return rows.map((row) => ({
        providerId: row.provider_id as ProviderId,
        period: { start: row.blocked_start, end: row.blocked_end },
      }));
    },
  };
}

function customerStore(trx: ScopedTransaction): CustomerStore {
  const COLUMNS = ['id', 'key_id', 'personal_data', 'created_at'] as const;
  const toSealed = (row: {
    id: string;
    key_id: string;
    personal_data: Buffer;
    created_at: Date;
  }) => ({
    id: row.id as CustomerId,
    keyId: row.key_id,
    personalData: row.personal_data,
    createdAt: row.created_at,
  });
  return {
    async insert(scope, customer) {
      await trx
        .insertInto('booking.customers')
        .values({
          id: customer.id,
          tenant_id: scope.tenantId,
          brand_id: scope.brandId,
          key_id: customer.keyId,
          personal_data: Buffer.from(customer.personalData),
          phone_lookup: customer.phoneLookup === null ? null : Buffer.from(customer.phoneLookup),
          line_id_lookup:
            customer.lineIdLookup === null ? null : Buffer.from(customer.lineIdLookup),
          created_by_type: customer.createdBy.type,
          created_by_id: customer.createdBy.id,
          created_at: customer.createdAt,
          updated_at: customer.createdAt,
        })
        .execute();
    },

    async get(scope, id) {
      const row = await trx
        .selectFrom('booking.customers')
        .select(COLUMNS)
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .where('id', '=', id)
        .executeTakeFirst();
      return row === undefined ? undefined : toSealed(row);
    },

    async exists(scope, id) {
      const row = await trx
        .selectFrom('booking.customers')
        .select('id')
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .where('id', '=', id)
        .executeTakeFirst();
      return row !== undefined;
    },

    async findByPhoneLookup(scope, lookup, limit) {
      const rows = await trx
        .selectFrom('booking.customers')
        .select(COLUMNS)
        .where('tenant_id', '=', scope.tenantId)
        .where('brand_id', '=', scope.brandId)
        .where('phone_lookup', '=', Buffer.from(lookup))
        .orderBy('id')
        .limit(limit)
        .execute();
      return rows.map(toSealed);
    },
  };
}

function reminderStore(trx: ScopedTransaction): ReminderStore {
  return {
    async lockConfirmedBooking(tenantId, bookingId, startsAt) {
      const row = await trx
        .selectFrom('booking.bookings')
        .select('brand_id')
        .where('tenant_id', '=', tenantId)
        .where('id', '=', bookingId)
        .where('status', '=', 'confirmed')
        .where('starts_at', '=', startsAt)
        .forUpdate()
        .executeTakeFirst();
      return row === undefined ? undefined : { brandId: row.brand_id as BrandId };
    },

    async recordReminder(tenantId, reminder) {
      const row = await trx
        .insertInto('booking.reminders')
        .values({
          id: reminder.id,
          tenant_id: tenantId,
          booking_id: reminder.bookingId,
          kind: reminder.kind,
          session_starts_at: reminder.sessionStartsAt,
          due_at: reminder.dueAt,
          recorded_at: reminder.recordedAt,
        })
        .onConflict((conflict) => conflict.constraint('reminders_once_key').doNothing())
        .returning('id')
        .executeTakeFirst();
      return row !== undefined;
    },
  };
}

function effects(trx: ScopedTransaction, tenantId: TenantId, ids: IdGenerator): BookingEffects {
  return {
    async audit(record) {
      const recorded = await appendAuditEvent(trx, { ...record, tenantId }, ids);
      if (!recorded.ok) throw recorded.error;
    },
    async publish(event) {
      const enqueued = await enqueueOutboxEvent(trx, { ...event, tenantId }, ids);
      if (!enqueued.ok) throw enqueued.error;
    },
  };
}

/**
 * The booking unit of work on PostgreSQL as `agency_app`: one transaction per use case, RLS scoped
 * to the tenant, audit and outbox in the same transaction. Expected constraint violations come out
 * as {@link AppError}s (see {@link translateDatabaseError}).
 */
export function createKyselyBookingUnitOfWork(db: Database, ids: IdGenerator): BookingUnitOfWork {
  const attempt = <T>(tenantId: TenantId, work: (tx: BookingTransaction) => Promise<T>) =>
    withAccessScope(db, { tenantId }, (trx) =>
      work({
        catalogue: catalogueStore(trx),
        schedules: scheduleStore(trx),
        bookings: bookingStore(trx),
        customers: customerStore(trx),
        reminders: reminderStore(trx),
        effects: effects(trx, tenantId, ids),
      }),
    );

  return {
    async run(tenantId, work) {
      for (let tries = 1; ; tries += 1) {
        try {
          return await attempt(tenantId, work);
        } catch (error) {
          // Two requests racing for one provider's time can deadlock on the exclusion
          // constraint (each waits for the other's uncommitted row). PostgreSQL aborts one; run
          // it again, and it then sees the winner's booking and is refused as busy.
          if (TRANSIENT.has(sqlError(error).code ?? '') && tries < MAX_TRIES) continue;
          throw translateDatabaseError(error) ?? error;
        }
      }
    },
  };
}

/** deadlock_detected, serialization_failure: safe to retry the whole transaction. */
const TRANSIENT = new Set(['40P01', '40001']);
const MAX_TRIES = 3;

/**
 * Confirmed sessions starting soon, across tenants, through the worker's system role (the outbox
 * relay's): it may read only four columns of confirmed bookings (migration 0019).
 */
export function createReminderScanner(scheduler: Database): ReminderScanner {
  return {
    async listConfirmedStarting(within, limit) {
      const rows = await scheduler
        .selectFrom('booking.bookings')
        .select(['tenant_id', 'id', 'starts_at'])
        .where('status', '=', 'confirmed')
        .where('starts_at', '>', within.start)
        .where('starts_at', '<=', within.end)
        .orderBy('starts_at')
        .orderBy('id')
        .limit(limit)
        .execute();
      return rows.map((row) => ({
        tenantId: row.tenant_id as TenantId,
        bookingId: row.id as BookingId,
        startsAt: row.starts_at,
      }));
    },
  };
}
