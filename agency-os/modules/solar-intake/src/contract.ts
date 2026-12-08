/**
 * The Solar Intake contract for clients (ADR 0051): closed lists, limits, the consent notices and
 * the pure estimator, with no database code behind them. The API route schemas, the LIFF app, the
 * Ops Console and the MCP server use these, so what a customer submits and what staff see are
 * checked against the same rules.
 */
export { CONSENT_VERSION, INTAKE_CONSENT_TH, PEA_LOOKUP_CONSENT_TH } from './domain/consent.js';
export {
  DAYTIME_USE,
  MAX_OFFERS,
  PLANNED_LOADS,
  SYSTEM_TYPES,
  averageMonthlyKwh,
  estimate,
  monthlyProductionWh,
  parseEstimatorSettings,
  type DaytimeUse,
  type Estimate,
  type EstimateInput,
  type EstimateUnavailable,
  type EstimateUnavailableReason,
  type EstimatorSettings,
  type Offer,
  type PlannedLoad,
  type Range,
  type SystemType,
} from './domain/estimator.js';
export {
  BATTERY_INTEREST,
  ELECTRICAL_PHASES,
  MAX_ADDRESS_NOTE_CHARS,
  MAX_BILL_SATANG,
  MAX_CUSTOMER_NOTE_CHARS,
  MAX_SURVEY_DAYS_AHEAD,
  MAX_SURVEY_SLOTS,
  ROOF_TYPES,
  SURVEY_WINDOWS,
  THAILAND_BOUNDS,
  USAGE_KINDS,
  parseIntakeSubmission,
  parseLocation,
  systemTypeFor,
  type BatteryInterest,
  type ElectricalPhase,
  type IntakeSubmission,
  type IntakeSubmissionInput,
  type Location,
  type RoofType,
  type SurveySlot,
  type SurveyWindow,
  type UsageAnswer,
  type UsageKind,
} from './domain/intake.js';
export {
  INTAKE_STATUSES,
  MAX_QUOTE_SATANG,
  changeStatus,
  isFinalStatus,
  type IntakeStatus,
  type StatusChange,
} from './domain/lifecycle.js';
export { normaliseReferenceCode } from './domain/reference.js';
export {
  MAX_MONTHLY_KWH,
  MAX_TARIFF_TIERS,
  kwhForBill,
  monthlyBillSatang,
  parseTariff,
  type Tariff,
  type TariffTier,
} from './domain/tariff.js';
export {
  MAX_ACCOUNT_DIGITS,
  MAX_USAGE_MONTHS,
  normaliseUsageMonths,
  parsePeaAccount,
  type PeaAccount,
  type UsageMonth,
} from './domain/utility-account.js';
