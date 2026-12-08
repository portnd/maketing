import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { CONSENT_VERSION } from './consent.js';
import {
  DAYTIME_USE,
  PLANNED_LOADS,
  type DaytimeUse,
  type PlannedLoad,
  type SystemType,
} from './estimator.js';
import { integerIn, invalid, oneOf, optionalText } from './validation.js';

/**
 * What a customer submits from the LIFF app (ADR 0051 §8), checked before anything is stored.
 * Only what the engineer needs: no name, phone or picture (LINE already shows them in the chat).
 */

export const ROOF_TYPES = ['tile', 'metal_sheet', 'concrete_deck', 'unsure'] as const;
export type RoofType = (typeof ROOF_TYPES)[number];

export const BATTERY_INTEREST = ['yes', 'no', 'unsure'] as const;
export type BatteryInterest = (typeof BATTERY_INTEREST)[number];

export const ELECTRICAL_PHASES = ['single', 'three', 'unsure'] as const;
export type ElectricalPhase = (typeof ELECTRICAL_PHASES)[number];

export const SURVEY_WINDOWS = ['morning', 'afternoon'] as const;
export type SurveyWindow = (typeof SURVEY_WINDOWS)[number];

export const USAGE_KINDS = ['pea_lookup', 'bill_amount', 'unsure'] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

/** Thailand's bounding box: a pin outside it is a mistake, not a customer. */
export const THAILAND_BOUNDS = { minLat: 5.5, maxLat: 20.5, minLng: 97.3, maxLng: 105.7 } as const;
export const MAX_SURVEY_SLOTS = 3;
/** Survey dates from tomorrow to this many days ahead (Asia/Bangkok). */
export const MAX_SURVEY_DAYS_AHEAD = 60;
export const MAX_ADDRESS_NOTE_CHARS = 200;
export const MAX_CUSTOMER_NOTE_CHARS = 500;
/** A month's bill a home could plausibly pay: up to 1 million baht. */
export const MAX_BILL_SATANG = 100_000_000;

export interface Location {
  readonly lat: number;
  readonly lng: number;
}

export interface SurveySlot {
  /** `YYYY-MM-DD`, a Bangkok calendar date. */
  readonly date: string;
  readonly window: SurveyWindow;
}

export type UsageAnswer =
  | { readonly kind: 'pea_lookup' }
  | { readonly kind: 'bill_amount'; readonly amountSatang: number }
  | { readonly kind: 'unsure' };

export interface IntakeSubmissionInput {
  readonly consentVersion: string;
  readonly location: Location;
  readonly addressNote?: string | null;
  readonly roofType: string;
  readonly daytimeUse: string;
  readonly plannedLoads: readonly string[];
  readonly batteryInterest: string;
  readonly phase: string;
  readonly usage: { readonly kind: string; readonly amountSatang?: number };
  readonly surveySlots: readonly { readonly date: string; readonly window: string }[];
  readonly note?: string | null;
}

export interface IntakeSubmission {
  readonly consentVersion: string;
  readonly location: Location;
  readonly addressNote: string | null;
  readonly roofType: RoofType;
  readonly daytimeUse: DaytimeUse;
  readonly plannedLoads: readonly PlannedLoad[];
  readonly batteryInterest: BatteryInterest;
  readonly phase: ElectricalPhase;
  readonly usage: UsageAnswer;
  readonly surveySlots: readonly SurveySlot[];
  readonly note: string | null;
}

const ENTITY = 'intake';
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const DAY_MS = 86_400_000;

/** Rounds to six decimals (about 11 cm), the column's precision, and keeps it inside Thailand. */
export function parseLocation(input: Location): Result<Location, AppError> {
  const { lat, lng } = input;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return err(invalid(ENTITY, 'location', 'latitude and longitude must be numbers'));
  }
  const rounded = { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 };
  const b = THAILAND_BOUNDS;
  if (
    rounded.lat < b.minLat ||
    rounded.lat > b.maxLat ||
    rounded.lng < b.minLng ||
    rounded.lng > b.maxLng
  ) {
    return err(invalid(ENTITY, 'location', 'must be in Thailand'));
  }
  return ok(rounded);
}

/** Days since 1970-01-01 for a real `YYYY-MM-DD` date, or `null`. */
export function epochDay(iso: string): number | null {
  const match = ISO_DATE.exec(iso);
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const back = new Date(time);
  // Date.UTC rolls 2026-02-30 over to March; a real date round-trips.
  if (
    back.getUTCFullYear() !== year ||
    back.getUTCMonth() !== month - 1 ||
    back.getUTCDate() !== day
  ) {
    return null;
  }
  return time / DAY_MS;
}

function parseSlots(
  input: IntakeSubmissionInput['surveySlots'],
  todayIso: string,
): Result<SurveySlot[], AppError> {
  if (input.length > MAX_SURVEY_SLOTS) {
    return err(invalid(ENTITY, 'surveySlots', `at most ${String(MAX_SURVEY_SLOTS)} choices`));
  }
  const today = epochDay(todayIso);
  if (today === null) throw new Error(`parseSlots needs a valid today, got ${todayIso}`);
  const slots: SurveySlot[] = [];
  const seen = new Set<string>();
  for (const [index, slot] of input.entries()) {
    const field = `surveySlots.${String(index)}`;
    const day = epochDay(slot.date);
    if (day === null) return err(invalid(ENTITY, `${field}.date`, 'must be a date (YYYY-MM-DD)'));
    if (day <= today || day > today + MAX_SURVEY_DAYS_AHEAD) {
      return err(
        invalid(
          ENTITY,
          `${field}.date`,
          `must be from tomorrow to ${String(MAX_SURVEY_DAYS_AHEAD)} days ahead`,
        ),
      );
    }
    const window = oneOf(ENTITY, `${field}.window`, slot.window, SURVEY_WINDOWS);
    if (!window.ok) return window;
    const key = `${slot.date}:${window.value}`;
    if (seen.has(key)) return err(invalid(ENTITY, field, 'the same date and time twice'));
    seen.add(key);
    slots.push({ date: slot.date, window: window.value });
  }
  // Calendar order; on the same day the morning comes first.
  const order = (slot: SurveySlot): string =>
    `${slot.date}:${String(SURVEY_WINDOWS.indexOf(slot.window))}`;
  return ok(slots.sort((a, b) => order(a).localeCompare(order(b))));
}

function parseUsage(input: IntakeSubmissionInput['usage']): Result<UsageAnswer, AppError> {
  const kind = oneOf(ENTITY, 'usage.kind', input.kind, USAGE_KINDS);
  if (!kind.ok) return kind;
  if (kind.value !== 'bill_amount') return ok({ kind: kind.value });
  const amount = integerIn(
    ENTITY,
    'usage.amountSatang',
    input.amountSatang ?? Number.NaN,
    100,
    MAX_BILL_SATANG,
  );
  if (!amount.ok) return amount;
  return ok({ kind: 'bill_amount', amountSatang: amount.value });
}

function parsePlannedLoads(input: readonly string[]): Result<PlannedLoad[], AppError> {
  const loads: PlannedLoad[] = [];
  for (const [index, value] of input.entries()) {
    const load = oneOf(ENTITY, `plannedLoads.${String(index)}`, value, PLANNED_LOADS);
    if (!load.ok) return load;
    if (!loads.includes(load.value)) loads.push(load.value);
  }
  return ok(loads.sort());
}

/**
 * Checks a submission. `todayIso` is today's Bangkok date from the injected clock; the consent
 * must be the current version, so nobody is held to text they were never shown.
 */
export function parseIntakeSubmission(
  input: IntakeSubmissionInput,
  todayIso: string,
): Result<IntakeSubmission, AppError> {
  if (input.consentVersion !== CONSENT_VERSION) {
    return err(invalid(ENTITY, 'consentVersion', 'consent to the current notice is required'));
  }
  const location = parseLocation(input.location);
  if (!location.ok) return location;
  const addressNote = optionalText(
    ENTITY,
    'addressNote',
    input.addressNote,
    MAX_ADDRESS_NOTE_CHARS,
  );
  if (!addressNote.ok) return addressNote;
  const roofType = oneOf(ENTITY, 'roofType', input.roofType, ROOF_TYPES);
  if (!roofType.ok) return roofType;
  const daytimeUse = oneOf(ENTITY, 'daytimeUse', input.daytimeUse, DAYTIME_USE);
  if (!daytimeUse.ok) return daytimeUse;
  const plannedLoads = parsePlannedLoads(input.plannedLoads);
  if (!plannedLoads.ok) return plannedLoads;
  const battery = oneOf(ENTITY, 'batteryInterest', input.batteryInterest, BATTERY_INTEREST);
  if (!battery.ok) return battery;
  const phase = oneOf(ENTITY, 'phase', input.phase, ELECTRICAL_PHASES);
  if (!phase.ok) return phase;
  const usage = parseUsage(input.usage);
  if (!usage.ok) return usage;
  const slots = parseSlots(input.surveySlots, todayIso);
  if (!slots.ok) return slots;
  const note = optionalText(ENTITY, 'note', input.note, MAX_CUSTOMER_NOTE_CHARS);
  if (!note.ok) return note;
  return ok({
    consentVersion: input.consentVersion,
    location: location.value,
    addressNote: addressNote.value,
    roofType: roofType.value,
    daytimeUse: daytimeUse.value,
    plannedLoads: plannedLoads.value,
    batteryInterest: battery.value,
    phase: phase.value,
    usage: usage.value,
    surveySlots: slots.value,
    note: note.value,
  });
}

/** A battery means a hybrid system; "unsure" is priced as on-grid and the engineer discusses it. */
export function systemTypeFor(battery: BatteryInterest): SystemType {
  return battery === 'yes' ? 'hybrid' : 'on_grid';
}
