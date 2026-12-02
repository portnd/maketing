import { AppError, err, ok, type Result } from '@agency-os/kernel';
import type { AccountId, BrandId, DealId } from './ids.js';
import {
  CURRENCY_FORMAT,
  invalid,
  isCalendarDate,
  isMoneyMinor,
  MAX_MONEY_MINOR,
  oneOf,
  optionalText,
  requiredText,
} from './validation.js';

/**
 * Deals and their stages (ACTION_PLAN §6 W10–W11: lead → contacted → proposal sent →
 * negotiating → closed). The stage machine is pure, so its rules are tested exhaustively and
 * by property.
 */

export const DEAL_STAGES = [
  'lead',
  'contacted',
  'proposal_sent',
  'negotiating',
  'won',
  'lost',
] as const;
export type DealStage = (typeof DEAL_STAGES)[number];

export const OPEN_STAGES = ['lead', 'contacted', 'proposal_sent', 'negotiating'] as const;
export type OpenStage = (typeof OPEN_STAGES)[number];

export const TERMINAL_STAGES = ['won', 'lost'] as const;

/**
 * Allowed moves. Forward one step, or out to `lost` from any open stage. Two moves back are
 * allowed because they happen in real sales: a proposal is revised during negotiation
 * (negotiating → proposal_sent), and a prospect goes quiet before any proposal
 * (contacted → lead). `won` is reachable only from `proposal_sent` or `negotiating`, so every
 * won deal had a proposal; `won` and `lost` are terminal (a lost deal that comes back is a new
 * deal, so history stays honest).
 */
export const STAGE_TRANSITIONS: Readonly<Record<DealStage, readonly DealStage[]>> = {
  lead: ['contacted', 'lost'],
  contacted: ['proposal_sent', 'lead', 'lost'],
  proposal_sent: ['negotiating', 'won', 'lost'],
  negotiating: ['proposal_sent', 'won', 'lost'],
  won: [],
  lost: [],
};

export function canMoveStage(from: DealStage, to: DealStage): boolean {
  return STAGE_TRANSITIONS[from].includes(to);
}

export const isOpenStage = (stage: DealStage): stage is OpenStage =>
  (OPEN_STAGES as readonly string[]).includes(stage);

export const LOST_REASONS = [
  'no_budget',
  'timing',
  'no_response',
  'chose_competitor',
  'not_a_fit',
  'other',
] as const;
export type LostReason = (typeof LOST_REASONS)[number];

/** Win probability (whole percent) per open stage; won is 100 and lost is 0 by definition. */
export type StageProbabilities = Readonly<Record<OpenStage, number>>;

/**
 * Defaults until a brand sets its own (in its ICP settings). They follow common B2B practice:
 * a proposal on the table is a coin toss, negotiation is likelier than not.
 */
export const DEFAULT_STAGE_PROBABILITIES: StageProbabilities = {
  lead: 10,
  contacted: 20,
  proposal_sent: 50,
  negotiating: 70,
};

/** The probability of any stage, given a brand's open-stage settings. */
export function stageProbability(stage: DealStage, open: StageProbabilities): number {
  if (stage === 'won') return 100;
  if (stage === 'lost') return 0;
  return open[stage];
}

/**
 * Checks a brand's probabilities: whole percents 0–100 that never fall as a deal moves forward
 * (a later stage is never less likely to close than an earlier one).
 */
export function validateStageProbabilities(
  input: Readonly<Record<string, unknown>>,
): Result<StageProbabilities, AppError> {
  const values: Partial<Record<OpenStage, number>> = {};
  let previous = 0;
  for (const stage of OPEN_STAGES) {
    const value = input[stage];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100) {
      return err(
        invalid('stage probabilities', stage, `${stage} must be a whole percent from 0 to 100`),
      );
    }
    if (value < previous) {
      return err(
        invalid(
          'stage probabilities',
          stage,
          'probabilities must not fall from one stage to the next',
        ),
      );
    }
    previous = value;
    values[stage] = value;
  }
  return ok(values as StageProbabilities);
}

export const MAX_DEAL_TITLE_CHARS = 200;
export const MAX_OFFER_TEXT_CHARS = 2_000;
export const MAX_OFFER_NAME_CHARS = 200;
export const MAX_LOST_NOTE_CHARS = 1_000;

export interface Deal {
  readonly id: DealId;
  readonly brandId: BrandId;
  readonly accountId: AccountId;
  readonly title: string;
  readonly offerText: string | null;
  /** The name of an offer in the brand's approved profile at the time it was set. */
  readonly offerName: string | null;
  readonly valueMinor: number;
  readonly currency: string;
  readonly stage: DealStage;
  /** `YYYY-MM-DD`; null when nobody has guessed yet. */
  readonly expectedCloseDate: string | null;
  readonly lostReason: LostReason | null;
  readonly lostNote: string | null;
  readonly stageChangedAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** A new deal as it arrives (untrusted). */
export interface NewDealInput {
  readonly accountId: AccountId;
  readonly title: string;
  readonly offerText?: string | undefined;
  readonly offerName?: string | undefined;
  readonly valueMinor: number;
  readonly currency?: string | undefined;
  readonly expectedCloseDate?: string | undefined;
}

export interface ValidDeal {
  readonly accountId: AccountId;
  readonly title: string;
  readonly offerText: string | null;
  readonly offerName: string | null;
  readonly valueMinor: number;
  readonly currency: string;
  readonly expectedCloseDate: string | null;
}

function money(value: number): Result<number, AppError> {
  return isMoneyMinor(value)
    ? ok(value)
    : err(
        invalid(
          'deal',
          'valueMinor',
          `value must be whole minor units from 0 to ${String(MAX_MONEY_MINOR)}`,
        ),
      );
}

function closeDate(value: string | null | undefined): Result<string | null, AppError> {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return ok(null);
  return isCalendarDate(trimmed)
    ? ok(trimmed)
    : err(invalid('deal', 'expectedCloseDate', 'expected close date must be YYYY-MM-DD'));
}

/** A new deal starts as a `lead`. Currency defaults to THB (the agency's market). */
export function validateNewDeal(input: NewDealInput): Result<ValidDeal, AppError> {
  const title = requiredText('deal', 'title', input.title, MAX_DEAL_TITLE_CHARS);
  if (!title.ok) return title;
  const offerText = optionalText('deal', 'offerText', input.offerText, MAX_OFFER_TEXT_CHARS);
  if (!offerText.ok) return offerText;
  const offerName = optionalText('deal', 'offerName', input.offerName, MAX_OFFER_NAME_CHARS);
  if (!offerName.ok) return offerName;
  const value = money(input.valueMinor);
  if (!value.ok) return value;
  const currency = input.currency ?? 'THB';
  if (!CURRENCY_FORMAT.test(currency)) {
    return err(invalid('deal', 'currency', 'currency must be an ISO 4217 code such as THB'));
  }
  const date = closeDate(input.expectedCloseDate);
  if (!date.ok) return date;
  return ok({
    accountId: input.accountId,
    title: title.value,
    offerText: offerText.value,
    offerName: offerName.value,
    valueMinor: value.value,
    currency,
    expectedCloseDate: date.value,
  });
}

/** Changes to an open deal's details; a field left out stays as it is, null clears it. */
export interface DealChangesInput {
  readonly title?: string | undefined;
  readonly offerText?: string | null | undefined;
  readonly offerName?: string | null | undefined;
  readonly valueMinor?: number | undefined;
  readonly expectedCloseDate?: string | null | undefined;
}

export type DealChanges = Partial<
  Pick<Deal, 'title' | 'offerText' | 'offerName' | 'valueMinor' | 'expectedCloseDate'>
>;

export function validateDealChanges(input: DealChangesInput): Result<DealChanges, AppError> {
  const changes: { -readonly [K in keyof DealChanges]: DealChanges[K] } = {};
  if (input.title !== undefined) {
    const title = requiredText('deal', 'title', input.title, MAX_DEAL_TITLE_CHARS);
    if (!title.ok) return title;
    changes.title = title.value;
  }
  if (input.offerText !== undefined) {
    const offerText = optionalText('deal', 'offerText', input.offerText, MAX_OFFER_TEXT_CHARS);
    if (!offerText.ok) return offerText;
    changes.offerText = offerText.value;
  }
  if (input.offerName !== undefined) {
    const offerName = optionalText('deal', 'offerName', input.offerName, MAX_OFFER_NAME_CHARS);
    if (!offerName.ok) return offerName;
    changes.offerName = offerName.value;
  }
  if (input.valueMinor !== undefined) {
    const value = money(input.valueMinor);
    if (!value.ok) return value;
    changes.valueMinor = value.value;
  }
  if (input.expectedCloseDate !== undefined) {
    const date = closeDate(input.expectedCloseDate);
    if (!date.ok) return date;
    changes.expectedCloseDate = date.value;
  }
  if (Object.keys(changes).length === 0) {
    return err(invalid('deal', 'body', 'nothing to change'));
  }
  return ok(changes);
}

/** Details of a closed deal are history: they no longer change. */
export function applyDealChanges(
  deal: Deal,
  changes: DealChanges,
  now: Date,
): Result<Deal, AppError> {
  if (!isOpenStage(deal.stage)) {
    return err(
      new AppError('CONFLICT', `The deal is ${deal.stage} and can no longer change`, {
        details: { stage: deal.stage },
      }),
    );
  }
  return ok({ ...deal, ...changes, updatedAt: now });
}

/** A stage move as it arrives (untrusted). */
export interface StageMoveInput {
  readonly stage: string;
  readonly lostReason?: string | undefined;
  readonly lostNote?: string | undefined;
}

/**
 * Moves a deal to another stage:
 * - `VALIDATION_FAILED` for an unknown stage or lost reason, a lost reason on any other stage,
 *   or `lost` without a reason;
 * - `CONFLICT` for a move the stage machine does not allow (including from a terminal stage
 *   and to the stage it is already in).
 */
export function moveDealStage(
  deal: Deal,
  input: StageMoveInput,
  now: Date,
): Result<Deal, AppError> {
  if (!oneOf(DEAL_STAGES, input.stage)) {
    return err(invalid('stage move', 'stage', 'unknown stage'));
  }
  const to = input.stage;
  let lostReason: LostReason | null = null;
  let lostNote: string | null = null;
  if (to === 'lost') {
    if (!oneOf(LOST_REASONS, input.lostReason)) {
      return err(invalid('stage move', 'lostReason', 'a lost deal needs a reason from the list'));
    }
    lostReason = input.lostReason;
    const note = optionalText('stage move', 'lostNote', input.lostNote, MAX_LOST_NOTE_CHARS);
    if (!note.ok) return note;
    lostNote = note.value;
  } else if (input.lostReason !== undefined || input.lostNote !== undefined) {
    return err(invalid('stage move', 'lostReason', 'only a lost deal has a lost reason'));
  }
  if (!canMoveStage(deal.stage, to)) {
    return err(
      new AppError('CONFLICT', `A deal cannot move from ${deal.stage} to ${to}`, {
        details: { from: deal.stage, to },
      }),
    );
  }
  return ok({ ...deal, stage: to, lostReason, lostNote, stageChangedAt: now, updatedAt: now });
}
