import { z } from 'zod';
import type { Booking } from '../api/client';
import { addDays, bangkokDate, daysRange, mondayOf, parseDate } from './time';

const uuidSchema = z.uuid();
const isUuid = (value: string): boolean => uuidSchema.safeParse(value).success;

export type CalendarView = 'day' | 'week';

export interface BookingListView {
  readonly view: CalendarView;
  /** The first day shown (the Monday, for a week). */
  readonly firstDay: string;
  readonly days: readonly string[];
  /** The instants the list covers, for the API. */
  readonly range: { readonly from: string; readonly to: string };
  readonly previous: string;
  readonly next: string;
}

function single(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Which days the bookings page shows, from its query (`?date=YYYY-MM-DD&view=day|week`); anything
 * missing or malformed falls back to today, one day, in Bangkok.
 */
export function bookingListView(
  query: Readonly<Record<string, string | string[] | undefined>>,
  now: Date,
): BookingListView {
  const view: CalendarView = single(query['view']) === 'week' ? 'week' : 'day';
  const date = parseDate(single(query['date'])) ?? bangkokDate(now);
  const firstDay = view === 'week' ? mondayOf(date) : date;
  const length = view === 'week' ? 7 : 1;
  return {
    view,
    firstDay,
    days: Array.from({ length }, (_, index) => addDays(firstDay, index)),
    range: daysRange(firstDay, length),
    previous: addDays(firstDay, -length),
    next: addDays(firstDay, length),
  };
}

/** Bookings grouped by their Bangkok start date, in start order, for the days shown. */
export function bookingsByDay(
  days: readonly string[],
  bookings: readonly Booking[],
): ReadonlyMap<string, readonly Booking[]> {
  const grouped = new Map<string, Booking[]>(days.map((day) => [day, []]));
  const sorted = [...bookings].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  for (const booking of sorted) grouped.get(bangkokDate(new Date(booking.startsAt)))?.push(booking);
  return grouped;
}

/** The query of the new-booking page: service, area and day, each only when well formed. */
export function newBookingQuery(
  query: Readonly<Record<string, string | string[] | undefined>>,
  now: Date,
): { readonly serviceId?: string; readonly areaId?: string; readonly date: string } {
  const serviceId = single(query['serviceId']);
  const areaId = single(query['areaId']);
  return {
    ...(isUuid(serviceId) && { serviceId: serviceId.toLowerCase() }),
    ...(isUuid(areaId) && { areaId: areaId.toLowerCase() }),
    date: parseDate(single(query['date'])) ?? bangkokDate(now),
  };
}
