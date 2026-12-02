import {
  parseLocalDate,
  type AreaId,
  type AreaView,
  type BookingId,
  type BookingScope,
  type BookingService,
  type BookingView,
  type BrandId,
  type CatalogueService,
  type CustomerId,
  type CustomerService,
  type CustomerView,
  type ProviderId,
  type ProviderView,
  type ServiceId,
  type ServiceView,
  type TimeOffId,
  type TimeOffView,
} from '@agency-os/booking';
import { AppError, err, map, ok } from '@agency-os/kernel';
import type {
  AreaDto,
  BookableServiceDto,
  BookingDto,
  BookingPort,
  CustomerDto,
  ProviderDto,
  TenantAccessScope,
  TimeOffDto,
} from '../ports.js';

export function toServiceDto(view: ServiceView): BookableServiceDto {
  return {
    id: view.id,
    name: view.name,
    durationMinutes: view.durationMinutes,
    bufferMinutes: view.bufferMinutes,
    priceMinor: view.priceMinor,
    currency: view.currency,
    audience: view.audience,
    active: view.active,
    createdAt: view.createdAt.toISOString(),
  };
}

export function toProviderDto(view: ProviderView): ProviderDto {
  return {
    id: view.id,
    displayName: view.displayName,
    active: view.active,
    serviceIds: [...view.serviceIds],
    createdAt: view.createdAt.toISOString(),
  };
}

export function toAreaDto(view: AreaView): AreaDto {
  return {
    id: view.id,
    name: view.name,
    travelMinutes: view.travelMinutes,
    active: view.active,
    createdAt: view.createdAt.toISOString(),
  };
}

export function toTimeOffDto(view: TimeOffView): TimeOffDto {
  return {
    id: view.id,
    providerId: view.providerId,
    startsAt: view.startsAt.toISOString(),
    endsAt: view.endsAt.toISOString(),
    ...(view.note !== null && { note: view.note }),
    createdAt: view.createdAt.toISOString(),
  };
}

export function toBookingDto(view: BookingView): BookingDto {
  return {
    id: view.id,
    serviceId: view.serviceId,
    providerId: view.providerId,
    areaId: view.areaId,
    ...(view.customerId !== null && { customerId: view.customerId }),
    startsAt: view.startsAt.toISOString(),
    endsAt: view.endsAt.toISOString(),
    blockedFrom: view.blocked.start.toISOString(),
    blockedUntil: view.blocked.end.toISOString(),
    status: view.status,
    channel: view.channel,
    ...(view.notes !== null && { notes: view.notes }),
    priceMinor: view.priceMinor,
    currency: view.currency,
    ...(view.cancellation !== null && {
      cancellation: {
        reason: view.cancellation.reason,
        at: view.cancellation.at.toISOString(),
        late: view.cancellation.late,
      },
    }),
    createdBy: view.createdBy,
    createdAt: view.createdAt.toISOString(),
    updatedAt: view.updatedAt.toISOString(),
  };
}

export function toCustomerDto(view: CustomerView): CustomerDto {
  return {
    id: view.id,
    name: view.name,
    ...(view.phone !== undefined && { phone: view.phone }),
    ...(view.lineId !== undefined && { lineId: view.lineId }),
    ...(view.address !== undefined && { address: view.address }),
    createdAt: view.createdAt.toISOString(),
  };
}

const scopeOf = (scope: TenantAccessScope, brandId: string): BookingScope => ({
  tenantId: scope.tenantId,
  brandId: brandId as BrandId,
});

/** API callers are people; MCP clients call with a person's token, so they act as that person. */
const actorOf = (scope: TenantAccessScope) => ({ type: 'user' as const, id: scope.userId });

const badDate = (field: string) =>
  new AppError('VALIDATION_FAILED', `${field} is not a real date`, { details: { field } });

/** Adapts the booking module's services to the HTTP layer's port. */
export function createBookingAdapter(services: {
  readonly catalogue: CatalogueService;
  readonly bookings: BookingService;
  readonly customers: CustomerService;
}): BookingPort {
  const { catalogue, bookings, customers } = services;
  return {
    async listServices(scope, brandId) {
      return ok((await catalogue.listServices(scopeOf(scope, brandId))).map(toServiceDto));
    },
    async createService(scope, brandId, input) {
      return map(
        await catalogue.createService(scopeOf(scope, brandId), input, actorOf(scope)),
        toServiceDto,
      );
    },
    async updateService(scope, brandId, serviceId, input) {
      return map(
        await catalogue.updateService(
          scopeOf(scope, brandId),
          serviceId as ServiceId,
          input,
          actorOf(scope),
        ),
        toServiceDto,
      );
    },
    async listProviders(scope, brandId) {
      return ok((await catalogue.listProviders(scopeOf(scope, brandId))).map(toProviderDto));
    },
    async createProvider(scope, brandId, input) {
      return map(
        await catalogue.createProvider(scopeOf(scope, brandId), input, actorOf(scope)),
        toProviderDto,
      );
    },
    async updateProvider(scope, brandId, providerId, input) {
      return map(
        await catalogue.updateProvider(
          scopeOf(scope, brandId),
          providerId as ProviderId,
          input,
          actorOf(scope),
        ),
        toProviderDto,
      );
    },
    async listAreas(scope, brandId) {
      return ok((await catalogue.listAreas(scopeOf(scope, brandId))).map(toAreaDto));
    },
    async createArea(scope, brandId, input) {
      return map(
        await catalogue.createArea(scopeOf(scope, brandId), input, actorOf(scope)),
        toAreaDto,
      );
    },
    async updateArea(scope, brandId, areaId, input) {
      return map(
        await catalogue.updateArea(
          scopeOf(scope, brandId),
          areaId as AreaId,
          input,
          actorOf(scope),
        ),
        toAreaDto,
      );
    },
    async getWeeklyHours(scope, brandId, providerId) {
      return catalogue.getWeeklyHours(scopeOf(scope, brandId), providerId as ProviderId);
    },
    async replaceWeeklyHours(scope, brandId, providerId, windows) {
      return catalogue.replaceWeeklyHours(
        scopeOf(scope, brandId),
        providerId as ProviderId,
        windows,
        actorOf(scope),
      );
    },
    async listTimeOff(scope, brandId, providerId) {
      return map(
        await catalogue.listTimeOff(scopeOf(scope, brandId), providerId as ProviderId),
        (views) => views.map(toTimeOffDto),
      );
    },
    async addTimeOff(scope, brandId, providerId, input) {
      return map(
        await catalogue.addTimeOff(
          scopeOf(scope, brandId),
          providerId as ProviderId,
          {
            startsAt: new Date(input.startsAt),
            endsAt: new Date(input.endsAt),
            ...(input.note !== undefined && { note: input.note }),
          },
          actorOf(scope),
        ),
        toTimeOffDto,
      );
    },
    async removeTimeOff(scope, brandId, providerId, timeOffId) {
      return catalogue.removeTimeOff(
        scopeOf(scope, brandId),
        providerId as ProviderId,
        timeOffId as TimeOffId,
        actorOf(scope),
      );
    },
    async getSettings(scope, brandId) {
      return ok(await catalogue.getSettings(scopeOf(scope, brandId)));
    },
    async updateSettings(scope, brandId, settings) {
      return catalogue.updateSettings(scopeOf(scope, brandId), settings, actorOf(scope));
    },
    async findAvailability(scope, brandId, query) {
      const from = parseLocalDate(query.from);
      const to = parseLocalDate(query.to);
      if (from === undefined) return err(badDate('from'));
      if (to === undefined) return err(badDate('to'));
      const slots = await bookings.findAvailability(scopeOf(scope, brandId), {
        serviceId: query.serviceId as ServiceId,
        areaId: query.areaId as AreaId,
        from,
        to,
        ...(query.providerId !== undefined && { providerId: query.providerId as ProviderId }),
      });
      return map(slots, (list) =>
        list.map((slot) => ({
          providerId: slot.providerId,
          startsAt: slot.startsAt.toISOString(),
          endsAt: slot.endsAt.toISOString(),
        })),
      );
    },
    async listBookings(scope, brandId, filter, page) {
      const result = await bookings.listBookings(
        scopeOf(scope, brandId),
        {
          from: new Date(filter.from),
          to: new Date(filter.to),
          ...(filter.statuses !== undefined && { statuses: filter.statuses }),
          ...(filter.providerId !== undefined && { providerId: filter.providerId as ProviderId }),
        },
        {
          limit: page.limit,
          ...(page.after !== undefined && {
            after: { startsAt: page.after.startsAt, id: page.after.id as BookingId },
          }),
        },
      );
      return map(result, (found) => ({
        items: found.items.map(toBookingDto),
        ...(found.next !== undefined && { next: found.next }),
      }));
    },
    async getBooking(scope, brandId, bookingId) {
      return map(
        await bookings.getBooking(scopeOf(scope, brandId), bookingId as BookingId),
        toBookingDto,
      );
    },
    async requestBooking(scope, brandId, request) {
      return map(
        await bookings.requestBooking(
          scopeOf(scope, brandId),
          {
            serviceId: request.serviceId as ServiceId,
            areaId: request.areaId as AreaId,
            providerId: request.providerId as ProviderId,
            startsAt: new Date(request.startsAt),
            channel: request.channel,
            ...(request.customerId !== undefined && {
              customerId: request.customerId as CustomerId,
            }),
            ...(request.notes !== undefined && { notes: request.notes }),
          },
          actorOf(scope),
        ),
        toBookingDto,
      );
    },
    async rescheduleBooking(scope, brandId, bookingId, change) {
      return map(
        await bookings.reschedule(
          scopeOf(scope, brandId),
          bookingId as BookingId,
          {
            startsAt: new Date(change.startsAt),
            ...(change.providerId !== undefined && {
              providerId: change.providerId as ProviderId,
            }),
          },
          actorOf(scope),
        ),
        toBookingDto,
      );
    },
    async confirmBooking(scope, brandId, bookingId, change) {
      return map(
        await bookings.confirm(
          scopeOf(scope, brandId),
          bookingId as BookingId,
          change.customerId === undefined ? {} : { customerId: change.customerId as CustomerId },
          actorOf(scope),
        ),
        toBookingDto,
      );
    },
    async completeBooking(scope, brandId, bookingId) {
      return map(
        await bookings.complete(scopeOf(scope, brandId), bookingId as BookingId, actorOf(scope)),
        toBookingDto,
      );
    },
    async markNoShow(scope, brandId, bookingId) {
      return map(
        await bookings.markNoShow(scopeOf(scope, brandId), bookingId as BookingId, actorOf(scope)),
        toBookingDto,
      );
    },
    async cancelBooking(scope, brandId, bookingId, reason) {
      return map(
        await bookings.cancel(
          scopeOf(scope, brandId),
          bookingId as BookingId,
          reason,
          actorOf(scope),
        ),
        toBookingDto,
      );
    },
    async createCustomer(scope, brandId, input) {
      return map(
        await customers.createCustomer(scopeOf(scope, brandId), input, actorOf(scope)),
        (ref) => ({ id: ref.id, createdAt: ref.createdAt.toISOString() }),
      );
    },
    async readCustomer(scope, brandId, customerId) {
      return map(
        await customers.readCustomer(
          scopeOf(scope, brandId),
          customerId as CustomerId,
          actorOf(scope),
        ),
        toCustomerDto,
      );
    },
    async findCustomersByPhone(scope, brandId, phone) {
      return map(
        await customers.findByPhone(scopeOf(scope, brandId), phone, actorOf(scope)),
        (list) => list.map(toCustomerDto),
      );
    },
  };
}
