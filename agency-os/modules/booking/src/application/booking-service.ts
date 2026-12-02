import { AppError, err, ok, type Clock, type IdGenerator, type Result } from '@agency-os/kernel';
import {
  blockedPeriod,
  checkSlot,
  findFreeSlots,
  MAX_AVAILABILITY_DAYS,
  sessionEnd,
  slotProblemError,
  type FreeSlot,
  type Period,
  type ProviderSchedule,
  type SlotShape,
} from '../domain/availability.js';
import {
  BOOKING_CHANNELS,
  CANCELLATION_REASONS,
  isLateCancellation,
  isOpen,
  nextStatus,
  normaliseNotes,
  type BookingAction,
  type BookingChannel,
  type BookingStatus,
  type CancellationReason,
} from '../domain/booking.js';
import { DEFAULT_LATE_CANCELLATION_HOURS, invalid } from '../domain/catalogue.js';
import type { Actor, AreaId, BookingId, CustomerId, ProviderId, ServiceId } from '../domain/ids.js';
import { addDays, daysBetween, zonedInstant, type LocalDate } from '../domain/zoned-time.js';
import type {
  AreaView,
  BookingCursor,
  BookingFilter,
  BookingScope,
  BookingTransaction,
  BookingUnitOfWork,
  BookingView,
  Cancellation,
  ProviderView,
  ServiceView,
} from './ports.js';
import { transact } from './transaction.js';

export const MAX_BOOKINGS_PAGE = 200;
/** The longest span one bookings list may cover. */
export const MAX_LIST_DAYS = 62;

export interface AvailabilityQuery {
  readonly serviceId: ServiceId;
  readonly areaId: AreaId;
  readonly from: LocalDate;
  readonly to: LocalDate;
  /** Only this provider; all providers who deliver the service when left out. */
  readonly providerId?: ProviderId;
}

export interface BookingRequest {
  readonly serviceId: ServiceId;
  readonly areaId: AreaId;
  readonly providerId: ProviderId;
  readonly startsAt: Date;
  readonly channel: BookingChannel;
  /** Optional on a request (chat may not know the customer yet); required to confirm. */
  readonly customerId?: CustomerId;
  readonly notes?: string;
}

export interface BookingsPage {
  readonly items: readonly BookingView[];
  readonly next?: BookingCursor;
}

/**
 * Bookings of one brand: free slots, requests, and the moves a person makes afterwards. No double
 * booking: every write re-checks the provider's time in the transaction, and the database's
 * exclusion constraint settles concurrent requests (the loser gets CONFLICT). Every change is
 * audited and published as an outbox event (ids only) in the same transaction.
 */
export interface BookingService {
  findAvailability(
    scope: BookingScope,
    query: AvailabilityQuery,
  ): Promise<Result<readonly FreeSlot[], AppError>>;
  listBookings(
    scope: BookingScope,
    filter: BookingFilter,
    page: { readonly limit: number; readonly after?: BookingCursor },
  ): Promise<Result<BookingsPage, AppError>>;
  getBooking(scope: BookingScope, id: BookingId): Promise<Result<BookingView, AppError>>;
  /** Creates a booking in status `requested`; a person confirms it. */
  requestBooking(
    scope: BookingScope,
    request: BookingRequest,
    actor: Actor,
  ): Promise<Result<BookingView, AppError>>;
  reschedule(
    scope: BookingScope,
    id: BookingId,
    change: { readonly startsAt: Date; readonly providerId?: ProviderId },
    actor: Actor,
  ): Promise<Result<BookingView, AppError>>;
  confirm(
    scope: BookingScope,
    id: BookingId,
    change: { readonly customerId?: CustomerId },
    actor: Actor,
  ): Promise<Result<BookingView, AppError>>;
  complete(
    scope: BookingScope,
    id: BookingId,
    actor: Actor,
  ): Promise<Result<BookingView, AppError>>;
  markNoShow(
    scope: BookingScope,
    id: BookingId,
    actor: Actor,
  ): Promise<Result<BookingView, AppError>>;
  cancel(
    scope: BookingScope,
    id: BookingId,
    reason: CancellationReason,
    actor: Actor,
  ): Promise<Result<BookingView, AppError>>;
}

const EVENT_OF: Readonly<Record<BookingStatus, string>> = {
  requested: 'booking.requested',
  confirmed: 'booking.confirmed',
  completed: 'booking.completed',
  cancelled: 'booking.cancelled',
  no_show: 'booking.no_show',
};

const bookingNotFound = () => new AppError('NOT_FOUND', 'Booking not found');

/** The provider for a service: it exists, is active and delivers the service. */
function checkProvider(
  provider: ProviderView | undefined,
  service: ServiceView,
): Result<ProviderView, AppError> {
  if (provider?.active !== true) {
    return err(invalid('providerId', 'No such active provider'));
  }
  if (!provider.serviceIds.includes(service.id)) {
    return err(invalid('providerId', 'This provider does not deliver this service'));
  }
  return ok(provider);
}

function checkOffered(
  service: ServiceView | undefined,
  area: AreaView | undefined,
): Result<{ readonly service: ServiceView; readonly area: AreaView }, AppError> {
  if (service?.active !== true) return err(invalid('serviceId', 'No such active service'));
  if (area?.active !== true) return err(invalid('areaId', 'No such active area'));
  return ok({ service, area });
}

function shapeOf(service: ServiceView, area: AreaView): SlotShape {
  return {
    durationMinutes: service.durationMinutes,
    bufferMinutes: service.bufferMinutes,
    travelMinutes: area.travelMinutes,
  };
}

export function createBookingService(deps: {
  readonly uow: BookingUnitOfWork;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  readonly timeZone: string;
  readonly slotStepMinutes: number;
}): BookingService {
  /** The providers' schedules around `within`, leaving out the booking being moved. */
  async function scheduleOf(
    tx: BookingTransaction,
    scope: BookingScope,
    providerIds: readonly ProviderId[],
    within: Period,
    excluding?: BookingId,
  ): Promise<readonly ProviderSchedule[]> {
    const [windows, timeOff, busy] = await Promise.all([
      tx.schedules.listWeeklyHours(scope, providerIds),
      tx.schedules.listTimeOff(scope, providerIds, within),
      tx.bookings.listBusy(scope, providerIds, within, excluding),
    ]);
    return providerIds.map((providerId) => ({
      providerId,
      weeklyHours: windows.filter((window) => window.providerId === providerId),
      timeOff: timeOff
        .filter((off) => off.providerId === providerId)
        .map((off) => ({ start: off.startsAt, end: off.endsAt })),
      busy: busy.filter((entry) => entry.providerId === providerId).map((entry) => entry.period),
    }));
  }

  /** Whether `provider` can take a session of `shape` at `startsAt`; the blocked period if so. */
  async function claim(
    tx: BookingTransaction,
    scope: BookingScope,
    providerId: ProviderId,
    shape: SlotShape,
    startsAt: Date,
    excluding?: BookingId,
  ): Promise<Result<Period, AppError>> {
    const probe = blockedPeriod(startsAt, shape);
    const schedules = await scheduleOf(tx, scope, [providerId], probe, excluding);
    const schedule: ProviderSchedule = schedules[0] ?? {
      providerId,
      weeklyHours: [],
      timeOff: [],
      busy: [],
    };
    const checked = checkSlot({
      shape,
      schedule,
      startsAt,
      now: deps.clock.now(),
      timeZone: deps.timeZone,
    });
    return checked.ok ? checked : err(slotProblemError(checked.error));
  }

  async function record(
    tx: BookingTransaction,
    scope: BookingScope,
    booking: BookingView,
    actor: Actor,
    action: string,
    eventType: string,
  ): Promise<void> {
    const now = deps.clock.now();
    await tx.effects.audit({
      occurredAt: now,
      actor,
      action: `booking.booking_${action}`,
      target: { type: 'booking', id: booking.id },
      metadata: {
        brand_id: scope.brandId,
        status: booking.status,
        provider_id: booking.providerId,
        starts_at: booking.startsAt.toISOString(),
        ...(booking.cancellation !== null && {
          reason: booking.cancellation.reason,
          late: booking.cancellation.late,
        }),
      },
    });
    await tx.effects.publish({
      aggregateType: 'booking',
      aggregateId: booking.id,
      eventType,
      payload: { bookingId: booking.id, brandId: scope.brandId },
      occurredAt: now,
    });
  }

  /** Confirm, complete, no-show or cancel: one locked read, one guarded update. */
  async function move(
    scope: BookingScope,
    id: BookingId,
    action: BookingAction,
    actor: Actor,
    extra: (
      tx: BookingTransaction,
      current: BookingView,
    ) => Promise<Result<{ customerId?: CustomerId; reason?: CancellationReason }, AppError>>,
  ): Promise<Result<BookingView, AppError>> {
    return transact(deps.uow, scope.tenantId, async (tx) => {
      const current = await tx.bookings.getForUpdate(scope, id);
      if (current === undefined) return err(bookingNotFound());
      const more = await extra(tx, current);
      if (!more.ok) return more;
      const customerId = more.value.customerId ?? current.customerId;
      const now = deps.clock.now();
      const status = nextStatus(current.status, action, {
        startsAt: current.startsAt,
        now,
        hasCustomer: customerId !== null,
      });
      if (!status.ok) return status;
      let cancellation: Cancellation | undefined;
      if (action === 'cancel') {
        const settings = await tx.catalogue.getSettings(scope);
        cancellation = {
          reason: more.value.reason ?? 'other',
          at: now,
          late: isLateCancellation(
            current.startsAt,
            now,
            settings?.lateCancellationHours ?? DEFAULT_LATE_CANCELLATION_HOURS,
          ),
        };
      }
      const updated = await tx.bookings.update(scope, id, {
        status: status.value,
        ...(customerId !== null && customerId !== current.customerId && { customerId }),
        ...(cancellation !== undefined && { cancellation }),
      });
      await record(tx, scope, updated, actor, status.value, EVENT_OF[status.value]);
      return ok(updated);
    });
  }

  const none = () => Promise.resolve(ok({}));

  return {
    async findAvailability(scope, query) {
      const days = daysBetween(query.from, query.to);
      if (days < 0 || days >= MAX_AVAILABILITY_DAYS) {
        return err(
          invalid(
            'to',
            `the range must run forwards and cover at most ${String(MAX_AVAILABILITY_DAYS)} days`,
          ),
        );
      }
      return transact(deps.uow, scope.tenantId, async (tx) => {
        const [service, area, providers] = await Promise.all([
          tx.catalogue.getService(scope, query.serviceId),
          tx.catalogue.getArea(scope, query.areaId),
          tx.catalogue.listProviders(scope),
        ]);
        const offered = checkOffered(service, area);
        if (!offered.ok) return offered;
        const eligible = providers
          .filter((provider) => provider.active && provider.serviceIds.includes(query.serviceId))
          .filter((provider) => query.providerId === undefined || provider.id === query.providerId)
          .map((provider) => provider.id);
        if (eligible.length === 0) return ok([]);
        // Every slot's blocked period lies inside a working window of one of these days.
        const within = {
          start: zonedInstant(query.from, 0, deps.timeZone),
          end: zonedInstant(addDays(query.to, 1), 0, deps.timeZone),
        };
        const schedules = await scheduleOf(tx, scope, eligible, within);
        return ok(
          findFreeSlots({
            shape: shapeOf(offered.value.service, offered.value.area),
            providers: schedules,
            from: query.from,
            to: query.to,
            now: deps.clock.now(),
            stepMinutes: deps.slotStepMinutes,
            timeZone: deps.timeZone,
          }),
        );
      });
    },

    async listBookings(scope, filter, page) {
      if (filter.to.getTime() <= filter.from.getTime()) {
        return err(invalid('to', 'to must be after from'));
      }
      if (filter.to.getTime() - filter.from.getTime() > MAX_LIST_DAYS * 86_400_000) {
        return err(invalid('to', `a list covers at most ${String(MAX_LIST_DAYS)} days`));
      }
      const limit = Math.min(Math.max(page.limit, 1), MAX_BOOKINGS_PAGE);
      const rows = await deps.uow.run(scope.tenantId, (tx) =>
        tx.bookings.list(scope, filter, {
          limit: limit + 1,
          ...(page.after !== undefined && { after: page.after }),
        }),
      );
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      return ok(
        rows.length > limit && last !== undefined
          ? { items, next: { startsAt: last.startsAt, id: last.id } }
          : { items },
      );
    },

    async getBooking(scope, id) {
      const booking = await deps.uow.run(scope.tenantId, (tx) => tx.bookings.get(scope, id));
      return booking === undefined ? err(bookingNotFound()) : ok(booking);
    },

    async requestBooking(scope, request, actor) {
      if (!BOOKING_CHANNELS.includes(request.channel)) {
        return err(invalid('channel', 'Unknown channel'));
      }
      const notes = normaliseNotes(request.notes);
      if (!notes.ok) return notes;
      return transact(deps.uow, scope.tenantId, async (tx) => {
        const [service, area, provider] = await Promise.all([
          tx.catalogue.getService(scope, request.serviceId),
          tx.catalogue.getArea(scope, request.areaId),
          tx.catalogue.getProvider(scope, request.providerId),
        ]);
        const offered = checkOffered(service, area);
        if (!offered.ok) return offered;
        const delivering = checkProvider(provider, offered.value.service);
        if (!delivering.ok) return delivering;
        if (
          request.customerId !== undefined &&
          !(await tx.customers.exists(scope, request.customerId))
        ) {
          return err(invalid('customerId', 'No such customer'));
        }
        const shape = shapeOf(offered.value.service, offered.value.area);
        const blocked = await claim(tx, scope, request.providerId, shape, request.startsAt);
        if (!blocked.ok) return blocked;
        const booking = await tx.bookings.insert(scope, {
          id: deps.ids.next<'BookingId'>(),
          serviceId: request.serviceId,
          providerId: request.providerId,
          areaId: request.areaId,
          customerId: request.customerId ?? null,
          startsAt: request.startsAt,
          endsAt: sessionEnd(request.startsAt, shape),
          blocked: blocked.value,
          channel: request.channel,
          notes: notes.value ?? null,
          priceMinor: offered.value.service.priceMinor,
          currency: offered.value.service.currency,
          createdBy: actor,
          createdAt: deps.clock.now(),
        });
        await record(tx, scope, booking, actor, 'requested', 'booking.requested');
        return ok(booking);
      });
    },

    async reschedule(scope, id, change, actor) {
      return transact(deps.uow, scope.tenantId, async (tx) => {
        const current = await tx.bookings.getForUpdate(scope, id);
        if (current === undefined) return err(bookingNotFound());
        if (!isOpen(current.status)) {
          return err(new AppError('CONFLICT', `A ${current.status} booking cannot be rescheduled`));
        }
        const providerId = change.providerId ?? current.providerId;
        const [service, area, provider] = await Promise.all([
          tx.catalogue.getService(scope, current.serviceId),
          tx.catalogue.getArea(scope, current.areaId),
          tx.catalogue.getProvider(scope, providerId),
        ]);
        // The booking keeps its service and area even if they were deactivated since.
        if (service === undefined || area === undefined) return err(bookingNotFound());
        const delivering = checkProvider(provider, service);
        if (!delivering.ok) return delivering;
        const shape = shapeOf(service, area);
        const blocked = await claim(tx, scope, providerId, shape, change.startsAt, id);
        if (!blocked.ok) return blocked;
        const updated = await tx.bookings.update(scope, id, {
          providerId,
          startsAt: change.startsAt,
          endsAt: sessionEnd(change.startsAt, shape),
          blocked: blocked.value,
        });
        await record(tx, scope, updated, actor, 'rescheduled', 'booking.rescheduled');
        return ok(updated);
      });
    },

    confirm: (scope, id, change, actor) =>
      move(scope, id, 'confirm', actor, async (tx) => {
        if (change.customerId === undefined) return ok({});
        return (await tx.customers.exists(scope, change.customerId))
          ? ok({ customerId: change.customerId })
          : err(invalid('customerId', 'No such customer'));
      }),

    complete: (scope, id, actor) => move(scope, id, 'complete', actor, none),

    markNoShow: (scope, id, actor) => move(scope, id, 'no_show', actor, none),

    cancel: (scope, id, reason, actor) =>
      CANCELLATION_REASONS.includes(reason)
        ? move(scope, id, 'cancel', actor, () => Promise.resolve(ok({ reason })))
        : Promise.resolve(err(invalid('reason', 'Unknown cancellation reason'))),
  };
}
