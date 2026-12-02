import {
  AREA_LIMITS,
  AUDIENCES,
  BOOKING_CHANNELS,
  BOOKING_STATUSES,
  CANCELLATION_REASONS,
  CUSTOMER_LIMITS,
  MAX_BOOKINGS_PAGE,
  MAX_LATE_CANCELLATION_HOURS,
  MAX_NOTES_LENGTH,
  MAX_TIME_OFF_NOTE,
  MAX_WEEKLY_WINDOWS,
  PROVIDER_LIMITS,
  SERVICE_LIMITS,
} from '@agency-os/booking';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { access, requireTenantScope } from '../http/access.js';
import { decodeCursor, encodeCursor } from '../http/cursor.js';
import type { BookingPort } from '../ports.js';

const datetime = z.iso.datetime({ offset: true });
const isoDate = z.iso.date();

const brandParams = z.object({ tenantId: z.uuid(), brandId: z.uuid() });
const serviceParams = brandParams.extend({ serviceId: z.uuid() });
const providerParams = brandParams.extend({ providerId: z.uuid() });
const areaParams = brandParams.extend({ areaId: z.uuid() });
const timeOffParams = providerParams.extend({ timeOffId: z.uuid() });
const bookingParams = brandParams.extend({ bookingId: z.uuid() });
const customerParams = brandParams.extend({ customerId: z.uuid() });

const minutes = (bounds: { readonly min: number; readonly max: number }) =>
  z.int().min(bounds.min).max(bounds.max).multipleOf(5);

const serviceInput = z.strictObject({
  name: z.string().trim().min(1).max(SERVICE_LIMITS.nameLength),
  durationMinutes: minutes(SERVICE_LIMITS.durationMinutes),
  bufferMinutes: minutes(SERVICE_LIMITS.bufferMinutes),
  priceMinor: z.int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  currency: z.string().regex(/^[A-Z]{3}$/),
  audience: z.enum(AUDIENCES),
  active: z.boolean(),
});
const serviceView = serviceInput.extend({ id: z.uuid(), createdAt: z.iso.datetime() });

const providerInput = z.strictObject({
  displayName: z.string().trim().min(1).max(PROVIDER_LIMITS.nameLength),
  active: z.boolean(),
  serviceIds: z.array(z.uuid()).max(PROVIDER_LIMITS.services),
});
const providerView = providerInput.extend({ id: z.uuid(), createdAt: z.iso.datetime() });

const areaInput = z.strictObject({
  name: z.string().trim().min(1).max(AREA_LIMITS.nameLength),
  travelMinutes: minutes(AREA_LIMITS.travelMinutes),
  active: z.boolean(),
});
const areaView = areaInput.extend({ id: z.uuid(), createdAt: z.iso.datetime() });

const weeklyWindow = z.strictObject({
  weekday: z.int().min(1).max(7),
  startMinute: z.int().min(0).max(1435).multipleOf(5),
  endMinute: z.int().min(5).max(1440).multipleOf(5),
});
const weeklyHours = z.object({ windows: z.array(weeklyWindow) });

const timeOffView = z.object({
  id: z.uuid(),
  providerId: z.uuid(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  note: z.string().optional(),
  createdAt: z.iso.datetime(),
});

const settingsView = z.strictObject({
  lateCancellationHours: z.int().min(0).max(MAX_LATE_CANCELLATION_HOURS),
});

const bookingView = z.object({
  id: z.uuid(),
  serviceId: z.uuid(),
  providerId: z.uuid(),
  areaId: z.uuid(),
  customerId: z.uuid().optional(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  blockedFrom: z.iso.datetime(),
  blockedUntil: z.iso.datetime(),
  status: z.enum(BOOKING_STATUSES),
  channel: z.enum(BOOKING_CHANNELS),
  notes: z.string().optional(),
  priceMinor: z.int().nonnegative(),
  currency: z.string().length(3),
  cancellation: z
    .object({ reason: z.enum(CANCELLATION_REASONS), at: z.iso.datetime(), late: z.boolean() })
    .optional(),
  createdBy: z.object({ type: z.enum(['user', 'agent', 'system']), id: z.string() }),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const customerView = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: z.string().optional(),
  lineId: z.string().optional(),
  address: z.string().optional(),
  createdAt: z.iso.datetime(),
});

const statusList = z
  .string()
  .max(100)
  .transform((value, context) => {
    const statuses = value.split(',');
    const allowed: readonly string[] = BOOKING_STATUSES;
    if (!statuses.every((status) => allowed.includes(status))) {
      context.addIssue({ code: 'custom', message: `statuses: ${BOOKING_STATUSES.join(', ')}` });
      return z.NEVER;
    }
    return statuses as (typeof BOOKING_STATUSES)[number][];
  });

const BASE = '/v1/tenants/:tenantId/brands/:brandId/booking';
const TAGS = ['booking'];

export interface BookingRouteLimits {
  /** Customer reads and phone searches open personal data: a tight per-caller budget. */
  readonly customerReadsPerMinute: number;
}

export const DEFAULT_BOOKING_LIMITS: BookingRouteLimits = { customerReadsPerMinute: 60 };

/**
 * Booking Engine (ADR 0032): a brand's catalogue, providers' schedules, free slots, bookings and
 * customers. Tenant-scoped with RLS underneath; personal data only through the customer routes
 * (`booking.customer.read`, audited). Requests are never confirmed on creation: a person confirms.
 */
export const bookingRoutes: FastifyPluginCallbackZod<{
  booking: BookingPort;
  limits: BookingRouteLimits;
}> = (app, options, done) => {
  const booking = options.booking;
  const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: Error }): T => {
    if (!result.ok) throw result.error;
    return result.value;
  };
  const customerLimit = {
    rateLimit: { max: options.limits.customerReadsPerMinute, timeWindow: 60_000 },
  };

  // ---- Catalogue ------------------------------------------------------------------------

  app.get(
    `${BASE}/services`,
    {
      config: { access: access.tenant('booking.read') },
      schema: {
        summary: 'Bookable services of a brand (active and inactive), oldest first',
        tags: TAGS,
        params: brandParams,
        response: { 200: z.object({ items: z.array(serviceView) }) },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return { items: [...unwrap(await booking.listServices(scope, request.params.brandId))] };
    },
  );

  app.post(
    `${BASE}/services`,
    {
      config: { access: access.tenant('booking.manage') },
      schema: {
        summary: 'Add a bookable service; the price is in minor units (satang)',
        tags: TAGS,
        params: brandParams,
        body: serviceInput,
        response: { 201: serviceView },
      },
    },
    async (request, reply) => {
      const scope = requireTenantScope(request.principal);
      return reply
        .code(201)
        .send(unwrap(await booking.createService(scope, request.params.brandId, request.body)));
    },
  );

  app.put(
    `${BASE}/services/:serviceId`,
    {
      config: { access: access.tenant('booking.manage') },
      schema: {
        summary: 'Replace a service; set active=false to stop offering it (bookings keep it)',
        tags: TAGS,
        params: serviceParams,
        body: serviceInput,
        response: { 200: serviceView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, serviceId } = request.params;
      return unwrap(await booking.updateService(scope, brandId, serviceId, request.body));
    },
  );

  app.get(
    `${BASE}/providers`,
    {
      config: { access: access.tenant('booking.read') },
      schema: {
        summary: 'Providers (practitioners) of a brand with the services each delivers',
        tags: TAGS,
        params: brandParams,
        response: { 200: z.object({ items: z.array(providerView) }) },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return { items: [...unwrap(await booking.listProviders(scope, request.params.brandId))] };
    },
  );

  app.post(
    `${BASE}/providers`,
    {
      config: { access: access.tenant('booking.manage') },
      schema: {
        summary: 'Add a provider and the services they deliver',
        tags: TAGS,
        params: brandParams,
        body: providerInput,
        response: { 201: providerView },
      },
    },
    async (request, reply) => {
      const scope = requireTenantScope(request.principal);
      return reply
        .code(201)
        .send(unwrap(await booking.createProvider(scope, request.params.brandId, request.body)));
    },
  );

  app.put(
    `${BASE}/providers/:providerId`,
    {
      config: { access: access.tenant('booking.manage') },
      schema: {
        summary: 'Replace a provider (name, active, services delivered)',
        tags: TAGS,
        params: providerParams,
        body: providerInput,
        response: { 200: providerView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, providerId } = request.params;
      return unwrap(await booking.updateProvider(scope, brandId, providerId, request.body));
    },
  );

  app.get(
    `${BASE}/areas`,
    {
      config: { access: access.tenant('booking.read') },
      schema: {
        summary: 'Service areas of a brand with their travel time',
        tags: TAGS,
        params: brandParams,
        response: { 200: z.object({ items: z.array(areaView) }) },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return { items: [...unwrap(await booking.listAreas(scope, request.params.brandId))] };
    },
  );

  app.post(
    `${BASE}/areas`,
    {
      config: { access: access.tenant('booking.manage') },
      schema: {
        summary:
          'Add a service area; travelMinutes is blocked before and after every session there',
        tags: TAGS,
        params: brandParams,
        body: areaInput,
        response: { 201: areaView },
      },
    },
    async (request, reply) => {
      const scope = requireTenantScope(request.principal);
      return reply
        .code(201)
        .send(unwrap(await booking.createArea(scope, request.params.brandId, request.body)));
    },
  );

  app.put(
    `${BASE}/areas/:areaId`,
    {
      config: { access: access.tenant('booking.manage') },
      schema: {
        summary: 'Replace a service area',
        tags: TAGS,
        params: areaParams,
        body: areaInput,
        response: { 200: areaView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, areaId } = request.params;
      return unwrap(await booking.updateArea(scope, brandId, areaId, request.body));
    },
  );

  // ---- Schedules ------------------------------------------------------------------------

  app.get(
    `${BASE}/providers/:providerId/weekly-hours`,
    {
      config: { access: access.tenant('booking.read') },
      schema: {
        summary:
          "A provider's recurring working hours: ISO weekday (1 = Monday) and minutes after local midnight (Asia/Bangkok)",
        tags: TAGS,
        params: providerParams,
        response: { 200: weeklyHours },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, providerId } = request.params;
      return { windows: [...unwrap(await booking.getWeeklyHours(scope, brandId, providerId))] };
    },
  );

  app.put(
    `${BASE}/providers/:providerId/weekly-hours`,
    {
      config: { access: access.tenant('booking.manage') },
      schema: {
        summary: "Replace a provider's whole week of working hours",
        tags: TAGS,
        params: providerParams,
        body: z.strictObject({ windows: z.array(weeklyWindow).max(MAX_WEEKLY_WINDOWS) }),
        response: { 200: weeklyHours },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, providerId } = request.params;
      const windows = unwrap(
        await booking.replaceWeeklyHours(scope, brandId, providerId, request.body.windows),
      );
      return { windows: [...windows] };
    },
  );

  app.get(
    `${BASE}/providers/:providerId/time-off`,
    {
      config: { access: access.tenant('booking.read') },
      schema: {
        summary: "A provider's absences that have not ended, earliest first",
        tags: TAGS,
        params: providerParams,
        response: { 200: z.object({ items: z.array(timeOffView) }) },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, providerId } = request.params;
      return { items: [...unwrap(await booking.listTimeOff(scope, brandId, providerId))] };
    },
  );

  app.post(
    `${BASE}/providers/:providerId/time-off`,
    {
      config: { access: access.tenant('booking.manage') },
      schema: {
        summary: 'Add an absence [startsAt, endsAt) for a provider (at most 366 days)',
        tags: TAGS,
        params: providerParams,
        body: z.strictObject({
          startsAt: datetime,
          endsAt: datetime,
          note: z.string().max(MAX_TIME_OFF_NOTE).optional(),
        }),
        response: { 201: timeOffView },
      },
    },
    async (request, reply) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, providerId } = request.params;
      return reply
        .code(201)
        .send(unwrap(await booking.addTimeOff(scope, brandId, providerId, request.body)));
    },
  );

  app.delete(
    `${BASE}/providers/:providerId/time-off/:timeOffId`,
    {
      config: { access: access.tenant('booking.manage') },
      schema: {
        summary: 'Remove an absence',
        tags: TAGS,
        params: timeOffParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, providerId, timeOffId } = request.params;
      unwrap(await booking.removeTimeOff(scope, brandId, providerId, timeOffId));
      return reply.code(204).send(null);
    },
  );

  app.get(
    `${BASE}/settings`,
    {
      config: { access: access.tenant('booking.read') },
      schema: {
        summary: "The brand's cancellation policy (default: late within 24 hours)",
        tags: TAGS,
        params: brandParams,
        response: { 200: settingsView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(await booking.getSettings(scope, request.params.brandId));
    },
  );

  app.put(
    `${BASE}/settings`,
    {
      config: { access: access.tenant('booking.manage') },
      schema: {
        summary: "Set the brand's cancellation policy",
        tags: TAGS,
        params: brandParams,
        body: settingsView,
        response: { 200: settingsView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      return unwrap(await booking.updateSettings(scope, request.params.brandId, request.body));
    },
  );

  // ---- Availability and bookings --------------------------------------------------------

  app.get(
    `${BASE}/availability`,
    {
      config: { access: access.tenant('booking.read') },
      schema: {
        summary: 'Free slots for a service in an area over local dates (at most 14 days)',
        description:
          'Every 15 minutes, per provider who delivers the service. A slot fits when travel to ' +
          'the area, the session, the buffer and travel back all lie inside one working window ' +
          'and clear of time off and other bookings. Dates are Asia/Bangkok calendar days.',
        tags: TAGS,
        params: brandParams,
        querystring: z.strictObject({
          serviceId: z.uuid(),
          areaId: z.uuid(),
          from: isoDate,
          to: isoDate,
          providerId: z.uuid().optional(),
        }),
        response: {
          200: z.object({
            items: z.array(
              z.object({
                providerId: z.uuid(),
                startsAt: z.iso.datetime(),
                endsAt: z.iso.datetime(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const items = unwrap(
        await booking.findAvailability(scope, request.params.brandId, request.query),
      );
      return { items: [...items] };
    },
  );

  app.get(
    `${BASE}/bookings`,
    {
      config: { access: access.tenant('booking.read') },
      schema: {
        summary: 'Bookings starting in [from, to) (at most 62 days), by start time, paged',
        description:
          '`status` filters by a comma-separated list. Bookings show a customer id only; ' +
          'personal data needs booking.customer.read.',
        tags: TAGS,
        params: brandParams,
        querystring: z.strictObject({
          from: datetime,
          to: datetime,
          status: statusList.optional(),
          providerId: z.uuid().optional(),
          limit: z.coerce.number().int().min(1).max(MAX_BOOKINGS_PAGE).default(100),
          cursor: z.string().max(256).optional(),
        }),
        response: {
          200: z.object({ items: z.array(bookingView), nextCursor: z.string().optional() }),
        },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { from, to, status, providerId, limit, cursor } = request.query;
      const after = cursor === undefined ? undefined : unwrap(decodeCursor(cursor));
      const page = unwrap(
        await booking.listBookings(
          scope,
          request.params.brandId,
          { from, to, statuses: status, providerId },
          { limit, after: after && { startsAt: after.createdAt, id: after.id } },
        ),
      );
      return {
        items: [...page.items],
        ...(page.next !== undefined && {
          nextCursor: encodeCursor({ createdAt: page.next.startsAt, id: page.next.id }),
        }),
      };
    },
  );

  app.post(
    `${BASE}/bookings`,
    {
      config: { access: access.tenant('booking.write') },
      schema: {
        summary: 'Request a booking (status requested); a person confirms it',
        description:
          'Answers 409 CONFLICT when the provider is already booked at that time (also when two ' +
          'requests race: the database refuses the second). `customerId` may follow at ' +
          'confirmation.',
        tags: TAGS,
        params: brandParams,
        body: z.strictObject({
          serviceId: z.uuid(),
          areaId: z.uuid(),
          providerId: z.uuid(),
          startsAt: datetime,
          channel: z.enum(BOOKING_CHANNELS),
          customerId: z.uuid().optional(),
          notes: z.string().max(MAX_NOTES_LENGTH).optional(),
        }),
        response: { 201: bookingView },
      },
    },
    async (request, reply) => {
      const scope = requireTenantScope(request.principal);
      return reply
        .code(201)
        .send(unwrap(await booking.requestBooking(scope, request.params.brandId, request.body)));
    },
  );

  app.get(
    `${BASE}/bookings/:bookingId`,
    {
      config: { access: access.tenant('booking.read') },
      schema: {
        summary: 'One booking',
        tags: TAGS,
        params: bookingParams,
        response: { 200: bookingView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, bookingId } = request.params;
      return unwrap(await booking.getBooking(scope, brandId, bookingId));
    },
  );

  app.post(
    `${BASE}/bookings/:bookingId/reschedule`,
    {
      config: { access: access.tenant('booking.write') },
      schema: {
        summary: 'Move a requested or confirmed booking (optionally to another provider)',
        tags: TAGS,
        params: bookingParams,
        body: z.strictObject({ startsAt: datetime, providerId: z.uuid().optional() }),
        response: { 200: bookingView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, bookingId } = request.params;
      return unwrap(await booking.rescheduleBooking(scope, brandId, bookingId, request.body));
    },
  );

  app.post(
    `${BASE}/bookings/:bookingId/confirm`,
    {
      config: { access: access.tenant('booking.write') },
      schema: {
        summary: 'Confirm a requested booking; it needs a customer (given here or before)',
        tags: TAGS,
        params: bookingParams,
        body: z.strictObject({ customerId: z.uuid().optional() }),
        response: { 200: bookingView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, bookingId } = request.params;
      return unwrap(await booking.confirmBooking(scope, brandId, bookingId, request.body));
    },
  );

  app.post(
    `${BASE}/bookings/:bookingId/complete`,
    {
      config: { access: access.tenant('booking.write') },
      schema: {
        summary: 'Mark a confirmed booking completed (once it has started)',
        tags: TAGS,
        params: bookingParams,
        response: { 200: bookingView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, bookingId } = request.params;
      return unwrap(await booking.completeBooking(scope, brandId, bookingId));
    },
  );

  app.post(
    `${BASE}/bookings/:bookingId/no-show`,
    {
      config: { access: access.tenant('booking.write') },
      schema: {
        summary: 'Mark a confirmed booking as a no-show (once it has started)',
        tags: TAGS,
        params: bookingParams,
        response: { 200: bookingView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, bookingId } = request.params;
      return unwrap(await booking.markNoShow(scope, brandId, bookingId));
    },
  );

  app.post(
    `${BASE}/bookings/:bookingId/cancel`,
    {
      config: { access: access.tenant('booking.write') },
      schema: {
        summary: "Cancel a booking with a reason; flags it late by the brand's policy",
        tags: TAGS,
        params: bookingParams,
        body: z.strictObject({ reason: z.enum(CANCELLATION_REASONS) }),
        response: { 200: bookingView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, bookingId } = request.params;
      return unwrap(await booking.cancelBooking(scope, brandId, bookingId, request.body.reason));
    },
  );

  // ---- Customers (personal data) --------------------------------------------------------

  app.post(
    `${BASE}/customers`,
    {
      config: { access: access.tenant('booking.write') },
      schema: {
        summary: 'Add a customer; their data is encrypted and not returned',
        description:
          'Needs a phone number (Thai numbers as typed, or +country code) or a LINE ID. The ' +
          'answer is the id only: reading the data back needs booking.customer.read.',
        tags: TAGS,
        params: brandParams,
        body: z.strictObject({
          name: z.string().min(1).max(CUSTOMER_LIMITS.name),
          phone: z.string().max(30).optional(),
          lineId: z.string().max(60).optional(),
          address: z.string().max(CUSTOMER_LIMITS.address).optional(),
        }),
        response: { 201: z.object({ id: z.uuid(), createdAt: z.iso.datetime() }) },
      },
    },
    async (request, reply) => {
      const scope = requireTenantScope(request.principal);
      return reply
        .code(201)
        .send(unwrap(await booking.createCustomer(scope, request.params.brandId, request.body)));
    },
  );

  app.post(
    `${BASE}/customers/search`,
    {
      config: { access: access.tenant('booking.customer.read'), ...customerLimit },
      schema: {
        summary: 'Find customers by phone number (decrypted; every customer shown is audited)',
        description:
          'A POST so the phone number never appears in a URL or an access log. Matching uses a ' +
          'keyed hash, never the stored data.',
        tags: TAGS,
        params: brandParams,
        body: z.strictObject({ phone: z.string().min(1).max(30) }),
        response: { 200: z.object({ items: z.array(customerView) }) },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const items = unwrap(
        await booking.findCustomersByPhone(scope, request.params.brandId, request.body.phone),
      );
      return { items: [...items] };
    },
  );

  app.get(
    `${BASE}/customers/:customerId`,
    {
      config: { access: access.tenant('booking.customer.read'), ...customerLimit },
      schema: {
        summary: "A customer's personal data (decrypted; every read is audited)",
        tags: TAGS,
        params: customerParams,
        response: { 200: customerView },
      },
    },
    async (request) => {
      const scope = requireTenantScope(request.principal);
      const { brandId, customerId } = request.params;
      return unwrap(await booking.readCustomer(scope, brandId, customerId));
    },
  );

  done();
};
