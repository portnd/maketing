import { AppError, err, ok, type Result, type UserId } from '@agency-os/kernel';
import { MAX_MONEY_MINOR, isMoneyMinor } from './arithmetic.js';

/**
 * Per-brand guardrails for budget proposals (ADR 0042, ACTION_PLAN §4.4 "every spend has a cap",
 * §8.8). They bound what anyone, a person or a chat, may propose; a proposal outside them is
 * refused, never saved.
 *
 * The kill switch is part of the same record so one row lock orders them: changing either takes
 * the row FOR UPDATE, and every proposal step reads it FOR SHARE in the same transaction. In v1 the
 * switch is a recorded instruction to stop: nothing here writes to an ad platform, so a person must
 * also pause the campaigns in Ads Manager until write access exists.
 */

/** 30%: the change per campaign the plan's example names; D7's L3 band is ±20%. */
export const DEFAULT_MAX_CHANGE_BP = 3_000;
/** At most doubling or halving-to-zero a budget in one proposal. */
export const MAX_CHANGE_BP_LIMIT = 10_000;
/** A week: performance numbers older than that are stale for a daily budget. */
export const DEFAULT_PROPOSAL_VALIDITY_DAYS = 7;
export const MAX_PROPOSAL_VALIDITY_DAYS = 30;
export const MAX_SPEND_CAPS = 10;
export const MAX_ALLOWED_CAMPAIGNS = 200;
/** Meta campaign ids are decimal strings (analytics.meta_ads_daily CHECK). */
export const CAMPAIGN_ID_FORMAT = /^[0-9]{1,30}$/;
export const CURRENCY_FORMAT = /^[A-Z]{3}$/;

export const KILL_SWITCH_STATES = ['active', 'stopped'] as const;
export type KillSwitchState = (typeof KILL_SWITCH_STATES)[number];

/** Why ads were stopped: a closed list, so the record never holds free text about people. */
export const STOP_REASONS = [
  'overspend',
  'performance_drop',
  'tracking_broken',
  'brand_safety',
  'policy_or_compliance',
  'billing_issue',
  'client_request',
  'other',
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export const RESUME_REASONS = ['issue_resolved', 'client_request', 'other'] as const;
export type ResumeReason = (typeof RESUME_REASONS)[number];

export type KillSwitchReason = StopReason | ResumeReason;
export const KILL_SWITCH_REASONS: readonly KillSwitchReason[] = [
  ...new Set<KillSwitchReason>([...STOP_REASONS, ...RESUME_REASONS]),
];

export interface KillSwitch {
  readonly state: KillSwitchState;
  /** The reason for the last change; null while the switch has never been used. */
  readonly reason: KillSwitchReason | null;
  readonly changedBy: UserId | null;
  readonly changedAt: Date | null;
}

export const NEVER_USED_KILL_SWITCH: KillSwitch = {
  state: 'active',
  reason: null,
  changedBy: null,
  changedAt: null,
};

export interface SpendCap {
  readonly currency: string;
  readonly dailyCapMinor: number;
  readonly monthlyCapMinor: number;
}

/** What a person sets in the guardrails form. */
export interface GuardrailSettings {
  readonly maxChangeBp: number;
  readonly proposalValidityDays: number;
  /** One per currency, ordered by currency. */
  readonly spendCaps: readonly SpendCap[];
  /** Sorted, unique. */
  readonly allowedCampaignIds: readonly string[];
}

export interface Guardrails extends GuardrailSettings {
  /** False until a person saves settings; until then nothing can be proposed. */
  readonly configured: boolean;
  readonly killSwitch: KillSwitch;
  readonly settingsUpdatedBy: UserId | null;
  readonly settingsUpdatedAt: Date | null;
}

/** A brand nobody has set up: no caps, no campaigns allowed, the switch never used. */
export const UNCONFIGURED_GUARDRAILS: Guardrails = {
  maxChangeBp: DEFAULT_MAX_CHANGE_BP,
  proposalValidityDays: DEFAULT_PROPOSAL_VALIDITY_DAYS,
  spendCaps: [],
  allowedCampaignIds: [],
  configured: false,
  killSwitch: NEVER_USED_KILL_SWITCH,
  settingsUpdatedBy: null,
  settingsUpdatedAt: null,
};

export interface GuardrailSettingsInput {
  readonly maxChangeBp: number;
  readonly proposalValidityDays: number;
  readonly spendCaps: readonly SpendCap[];
  readonly allowedCampaignIds: readonly string[];
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid guardrails: ${message}`, {
    details: { field },
  });
}

function validateCaps(caps: readonly SpendCap[]): Result<readonly SpendCap[], AppError> {
  if (caps.length > MAX_SPEND_CAPS) {
    return err(invalid('spendCaps', `at most ${String(MAX_SPEND_CAPS)} currencies`));
  }
  const seen = new Set<string>();
  for (const [index, cap] of caps.entries()) {
    const field = `spendCaps.${String(index)}`;
    if (!CURRENCY_FORMAT.test(cap.currency)) {
      return err(invalid(`${field}.currency`, 'currency must be a 3-letter ISO 4217 code'));
    }
    if (seen.has(cap.currency)) {
      return err(invalid(`${field}.currency`, 'one cap per currency'));
    }
    seen.add(cap.currency);
    if (!isMoneyMinor(cap.dailyCapMinor) || cap.dailyCapMinor < 1) {
      return err(
        invalid(
          `${field}.dailyCapMinor`,
          `the daily cap must be whole minor units from 1 to ${String(MAX_MONEY_MINOR)}`,
        ),
      );
    }
    if (!isMoneyMinor(cap.monthlyCapMinor) || cap.monthlyCapMinor < cap.dailyCapMinor) {
      return err(
        invalid(
          `${field}.monthlyCapMinor`,
          'the monthly cap must be whole minor units, at least the daily cap',
        ),
      );
    }
  }
  return ok(
    [...caps]
      .map((cap) => ({
        currency: cap.currency,
        dailyCapMinor: cap.dailyCapMinor,
        monthlyCapMinor: cap.monthlyCapMinor,
      }))
      .sort((a, b) => (a.currency < b.currency ? -1 : 1)),
  );
}

function validateCampaigns(ids: readonly string[]): Result<readonly string[], AppError> {
  const unique = new Set<string>();
  for (const [index, raw] of ids.entries()) {
    const id = raw.trim();
    if (!CAMPAIGN_ID_FORMAT.test(id)) {
      return err(
        invalid(`allowedCampaignIds.${String(index)}`, 'campaign ids are 1–30 digits (Meta ids)'),
      );
    }
    unique.add(id);
  }
  if (unique.size > MAX_ALLOWED_CAMPAIGNS) {
    return err(invalid('allowedCampaignIds', `at most ${String(MAX_ALLOWED_CAMPAIGNS)} campaigns`));
  }
  return ok([...unique].sort());
}

/**
 * Checks what a person set:
 * - maximum change per campaign 1–10,000 basis points (0.01%–100% of its current daily budget);
 * - a proposal stays valid 1–30 days after it is submitted;
 * - at most 10 caps, one per currency, daily ≥ 1 minor unit and monthly ≥ daily;
 * - at most 200 allowed campaigns, Meta ids (digits), duplicates dropped.
 */
export function validateGuardrailSettings(
  input: GuardrailSettingsInput,
): Result<GuardrailSettings, AppError> {
  if (
    !Number.isInteger(input.maxChangeBp) ||
    input.maxChangeBp < 1 ||
    input.maxChangeBp > MAX_CHANGE_BP_LIMIT
  ) {
    return err(
      invalid('maxChangeBp', `the maximum change must be 1–${String(MAX_CHANGE_BP_LIMIT)} bp`),
    );
  }
  if (
    !Number.isInteger(input.proposalValidityDays) ||
    input.proposalValidityDays < 1 ||
    input.proposalValidityDays > MAX_PROPOSAL_VALIDITY_DAYS
  ) {
    return err(
      invalid(
        'proposalValidityDays',
        `a proposal stays valid 1–${String(MAX_PROPOSAL_VALIDITY_DAYS)} days`,
      ),
    );
  }
  const caps = validateCaps(input.spendCaps);
  if (!caps.ok) return caps;
  const campaigns = validateCampaigns(input.allowedCampaignIds);
  if (!campaigns.ok) return campaigns;
  return ok({
    maxChangeBp: input.maxChangeBp,
    proposalValidityDays: input.proposalValidityDays,
    spendCaps: caps.value,
    allowedCampaignIds: campaigns.value,
  });
}

/** Applies saved settings, credited to the person who saved them. */
export function applySettings(
  current: Guardrails,
  settings: GuardrailSettings,
  by: UserId,
  now: Date,
): Guardrails {
  return {
    ...current,
    ...settings,
    configured: true,
    settingsUpdatedBy: by,
    settingsUpdatedAt: now,
  };
}

/** The settings fields that differ, for the audit record. */
export function changedSettings(before: Guardrails, after: GuardrailSettings): string[] {
  const fields = [
    'maxChangeBp',
    'proposalValidityDays',
    'spendCaps',
    'allowedCampaignIds',
  ] as const;
  return fields.filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
}

export function isStopReason(value: unknown): value is StopReason {
  return (STOP_REASONS as readonly unknown[]).includes(value);
}

export function isResumeReason(value: unknown): value is ResumeReason {
  return (RESUME_REASONS as readonly unknown[]).includes(value);
}

/** The reason when it fits the direction (a stop reason to stop, a resume reason to resume). */
function reasonFor(state: KillSwitchState, reason: string): KillSwitchReason | null {
  if (state === 'stopped') return isStopReason(reason) ? reason : null;
  return isResumeReason(reason) ? reason : null;
}

/**
 * Stops or resumes. The switch only flips (stopping a stopped brand is a conflict, so two people
 * pressing it at once leave one record), and the reason must fit the direction.
 */
export function changeKillSwitch(
  current: KillSwitch,
  change: { readonly state: KillSwitchState; readonly reason: string; readonly by: UserId },
  now: Date,
): Result<KillSwitch, AppError> {
  if (current.state === change.state) {
    return err(
      new AppError('CONFLICT', `The kill switch is already ${change.state}`, {
        details: { reason: 'kill_switch_unchanged', state: current.state },
      }),
    );
  }
  const reason = reasonFor(change.state, change.reason);
  if (reason === null) {
    return err(
      new AppError('VALIDATION_FAILED', 'The reason does not fit this change', {
        details: { field: 'reason' },
      }),
    );
  }
  return ok({
    state: change.state,
    reason,
    changedBy: change.by,
    changedAt: now,
  });
}
