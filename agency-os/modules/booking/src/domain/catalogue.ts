import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { DAY_MINUTES } from './zoned-time.js';

/** Mirrors the CHECK constraints of migration 0019, so a bad input never costs a transaction. */

export const AUDIENCES = ['b2c', 'b2b'] as const;
export type Audience = (typeof AUDIENCES)[number];

export const SERVICE_LIMITS = {
  nameLength: 200,
  durationMinutes: { min: 5, max: 720 },
  bufferMinutes: { min: 0, max: 240 },
} as const;
export const AREA_LIMITS = { nameLength: 100, travelMinutes: { min: 0, max: 240 } } as const;
export const PROVIDER_LIMITS = { nameLength: 100, services: 50 } as const;
export const MAX_WEEKLY_WINDOWS = 50;
export const MAX_TIME_OFF_DAYS = 366;
export const MAX_TIME_OFF_NOTE = 200;
export const MAX_LATE_CANCELLATION_HOURS = 720;
/** Until a brand sets its own policy: cancelling within 24 hours of the session is late. */
export const DEFAULT_LATE_CANCELLATION_HOURS = 24;
/** Every duration, buffer, travel time and working-hours bound is a multiple of this. */
export const MINUTE_STEP = 5;

export function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', message, { details: { field } });
}

function trimmedName(value: string, max: number, field: string): Result<string, AppError> {
  const name = value.trim();
  return name.length >= 1 && name.length <= max
    ? ok(name)
    : err(invalid(field, `${field} must be 1–${String(max)} characters`));
}

function minutes(
  value: number,
  bounds: { readonly min: number; readonly max: number },
  field: string,
): Result<number, AppError> {
  return Number.isInteger(value) &&
    value >= bounds.min &&
    value <= bounds.max &&
    value % MINUTE_STEP === 0
    ? ok(value)
    : err(
        invalid(
          field,
          `${field} must be ${String(bounds.min)}–${String(bounds.max)} in steps of ${String(MINUTE_STEP)}`,
        ),
      );
}

export interface ServiceInput {
  readonly name: string;
  readonly durationMinutes: number;
  readonly bufferMinutes: number;
  /** In the currency's minor unit (satang): never a float. */
  readonly priceMinor: number;
  readonly currency: string;
  readonly audience: Audience;
  readonly active: boolean;
}

export function validateService(input: ServiceInput): Result<ServiceInput, AppError> {
  const name = trimmedName(input.name, SERVICE_LIMITS.nameLength, 'name');
  if (!name.ok) return name;
  const duration = minutes(
    input.durationMinutes,
    SERVICE_LIMITS.durationMinutes,
    'durationMinutes',
  );
  if (!duration.ok) return duration;
  const buffer = minutes(input.bufferMinutes, SERVICE_LIMITS.bufferMinutes, 'bufferMinutes');
  if (!buffer.ok) return buffer;
  if (!Number.isSafeInteger(input.priceMinor) || input.priceMinor < 0) {
    return err(invalid('priceMinor', 'priceMinor must be a non-negative whole number'));
  }
  if (!/^[A-Z]{3}$/.test(input.currency)) {
    return err(invalid('currency', 'currency must be an ISO 4217 code, e.g. THB'));
  }
  if (!AUDIENCES.includes(input.audience)) {
    return err(invalid('audience', 'audience must be b2c or b2b'));
  }
  return ok({ ...input, name: name.value });
}

export interface ProviderInput {
  readonly displayName: string;
  readonly active: boolean;
  readonly serviceIds: readonly string[];
}

export function validateProvider(input: ProviderInput): Result<ProviderInput, AppError> {
  const name = trimmedName(input.displayName, PROVIDER_LIMITS.nameLength, 'displayName');
  if (!name.ok) return name;
  const serviceIds = [...new Set(input.serviceIds)].sort();
  if (serviceIds.length > PROVIDER_LIMITS.services) {
    return err(
      invalid(
        'serviceIds',
        `a provider delivers at most ${String(PROVIDER_LIMITS.services)} services`,
      ),
    );
  }
  return ok({ ...input, displayName: name.value, serviceIds });
}

export interface AreaInput {
  readonly name: string;
  readonly travelMinutes: number;
  readonly active: boolean;
}

export function validateArea(input: AreaInput): Result<AreaInput, AppError> {
  const name = trimmedName(input.name, AREA_LIMITS.nameLength, 'name');
  if (!name.ok) return name;
  const travel = minutes(input.travelMinutes, AREA_LIMITS.travelMinutes, 'travelMinutes');
  if (!travel.ok) return travel;
  return ok({ ...input, name: name.value });
}

/** One recurring working window in local time: weekday 1–7, minutes after midnight. */
export interface WeeklyWindow {
  readonly weekday: number;
  readonly startMinute: number;
  readonly endMinute: number;
}

/**
 * A provider's week: windows sorted by weekday and start, none overlapping another on the same
 * day (touching is fine: 09:00–12:00 and 12:00–18:00).
 */
export function validateWeeklyHours(
  windows: readonly WeeklyWindow[],
): Result<readonly WeeklyWindow[], AppError> {
  if (windows.length > MAX_WEEKLY_WINDOWS) {
    return err(invalid('windows', `at most ${String(MAX_WEEKLY_WINDOWS)} windows per provider`));
  }
  for (const window of windows) {
    const valid =
      Number.isInteger(window.weekday) &&
      window.weekday >= 1 &&
      window.weekday <= 7 &&
      Number.isInteger(window.startMinute) &&
      Number.isInteger(window.endMinute) &&
      window.startMinute >= 0 &&
      window.endMinute <= DAY_MINUTES &&
      window.startMinute < window.endMinute &&
      window.startMinute % MINUTE_STEP === 0 &&
      window.endMinute % MINUTE_STEP === 0;
    if (!valid) {
      return err(
        invalid(
          'windows',
          'each window needs weekday 1–7 and start < end within the day, in 5-minute steps',
        ),
      );
    }
  }
  const sorted = [...windows].sort((a, b) =>
    a.weekday !== b.weekday ? a.weekday - b.weekday : a.startMinute - b.startMinute,
  );
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const current = sorted[index];
    if (
      current !== undefined &&
      previous?.weekday === current.weekday &&
      current.startMinute < previous.endMinute
    ) {
      return err(invalid('windows', 'windows on the same day must not overlap'));
    }
  }
  return ok(sorted);
}

export interface TimeOffInput {
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly note?: string;
}

export function validateTimeOff(input: TimeOffInput): Result<TimeOffInput, AppError> {
  const start = input.startsAt.getTime();
  const end = input.endsAt.getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
    return err(invalid('endsAt', 'time off must end after it starts'));
  }
  if (end - start > MAX_TIME_OFF_DAYS * 24 * 3_600_000) {
    return err(invalid('endsAt', `time off may last at most ${String(MAX_TIME_OFF_DAYS)} days`));
  }
  const note = input.note?.trim();
  if (note !== undefined && note.length > MAX_TIME_OFF_NOTE) {
    return err(invalid('note', `note must be at most ${String(MAX_TIME_OFF_NOTE)} characters`));
  }
  return ok({
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    ...(note !== undefined && note !== '' && { note }),
  });
}

export function validateLateCancellationHours(hours: number): Result<number, AppError> {
  return Number.isInteger(hours) && hours >= 0 && hours <= MAX_LATE_CANCELLATION_HOURS
    ? ok(hours)
    : err(
        invalid(
          'lateCancellationHours',
          `lateCancellationHours must be 0–${String(MAX_LATE_CANCELLATION_HOURS)}`,
        ),
      );
}
