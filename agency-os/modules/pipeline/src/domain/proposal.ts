import { AppError, err, ok, type Result } from '@agency-os/kernel';
import type { ActorRef, BrandId, DealId, ProposalId } from './ids.js';
import type { ReviewState, ReviewStatus } from './review.js';
import {
  bangkokDate,
  charLength,
  invalid,
  isCalendarDate,
  isMoneyMinor,
  MAX_MONEY_MINOR,
  requiredText,
} from './validation.js';

/**
 * Proposals and quotes for a deal (ACTION_PLAN §6 W10: generated from Brand Brain offers,
 * checked by a person before sending). The chat drafts the wording; the totals always come
 * from here, in integer minor units, so a model never does the arithmetic on a price.
 */

export const PROPOSAL_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'rejected',
  'sent',
  'accepted',
  'declined',
] as const satisfies readonly (ReviewStatus | 'accepted' | 'declined')[];
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const PROPOSAL_OUTCOMES = ['accepted', 'declined'] as const;
export type ProposalOutcome = (typeof PROPOSAL_OUTCOMES)[number];

/** Thai VAT: 7% (in basis points, 1 bp = 0.01%). */
export const THAI_VAT_RATE_BP = 700;
/** 0 for a seller not registered for VAT; nothing above 30% is a real VAT rate. */
export const MAX_VAT_RATE_BP = 3_000;

export const MAX_LINES = 50;
export const MAX_LINE_DESCRIPTION_CHARS = 500;
export const MAX_QUANTITY = 10_000;
export const MAX_PROPOSAL_TITLE_CHARS = 200;
export const MAX_PROPOSAL_BODY_CHARS = 20_000;
/** A quote longer than a year is a contract, not a quote. */
export const MAX_VALIDITY_DAYS = 365;

export interface ProposalLine {
  readonly description: string;
  readonly quantity: number;
  readonly unitPriceMinor: number;
  readonly lineTotalMinor: number;
}

export interface ProposalTotals {
  readonly subtotalMinor: number;
  readonly discountMinor: number;
  readonly vatRateBp: number;
  readonly vatMinor: number;
  readonly totalMinor: number;
}

export interface Proposal extends ReviewState<ProposalStatus>, ProposalTotals {
  readonly id: ProposalId;
  readonly brandId: BrandId;
  readonly dealId: DealId;
  readonly title: string;
  readonly currency: string;
  readonly lines: readonly ProposalLine[];
  /** `YYYY-MM-DD`, Bangkok calendar. */
  readonly validUntil: string;
  readonly bodyMarkdown: string;
  readonly outcomeAt: Date | null;
  readonly createdBy: ActorRef;
  readonly createdAt: Date;
}

/**
 * Totals in integer minor units:
 * - line total = quantity × unit price; subtotal = Σ line totals;
 * - taxable = subtotal − discount (the discount is before VAT, as on a Thai tax invoice);
 * - VAT = taxable × rate / 10,000 rounded half up to the satang (the Revenue Department's
 *   two-decimal rounding), computed on the whole taxable amount, never per line;
 * - total = taxable + VAT.
 * BigInt keeps every intermediate product exact; inputs are bounded, so the results are safe
 * integers.
 */
export function computeTotals(
  lines: readonly Pick<ProposalLine, 'quantity' | 'unitPriceMinor'>[],
  discountMinor: number,
  vatRateBp: number,
): ProposalTotals {
  const subtotal = lines.reduce(
    (sum, line) => sum + BigInt(line.quantity) * BigInt(line.unitPriceMinor),
    0n,
  );
  const taxable = subtotal - BigInt(discountMinor);
  const vat = (taxable * BigInt(vatRateBp) + 5_000n) / 10_000n;
  return {
    subtotalMinor: Number(subtotal),
    discountMinor,
    vatRateBp,
    vatMinor: Number(vat),
    totalMinor: Number(taxable + vat),
  };
}

export interface ProposalLineInput {
  readonly description: string;
  readonly quantity: number;
  readonly unitPriceMinor: number;
}

export interface ProposalInput {
  readonly title: string;
  readonly lines: readonly ProposalLineInput[];
  readonly discountMinor?: number | undefined;
  readonly vatRateBp?: number | undefined;
  readonly validUntil: string;
  readonly bodyMarkdown: string;
}

export interface ValidProposal extends ProposalTotals {
  readonly title: string;
  readonly lines: readonly ProposalLine[];
  readonly validUntil: string;
  readonly bodyMarkdown: string;
}

function validateLines(
  lines: readonly ProposalLineInput[],
): Result<readonly ProposalLine[], AppError> {
  if (lines.length === 0 || lines.length > MAX_LINES) {
    return err(invalid('proposal', 'lines', `a proposal has 1–${String(MAX_LINES)} lines`));
  }
  const out: ProposalLine[] = [];
  for (const [index, line] of lines.entries()) {
    const field = `lines.${String(index)}`;
    const description = requiredText(
      'proposal',
      `${field}.description`,
      line.description,
      MAX_LINE_DESCRIPTION_CHARS,
    );
    if (!description.ok) return description;
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > MAX_QUANTITY) {
      return err(
        invalid('proposal', `${field}.quantity`, `quantity must be 1–${String(MAX_QUANTITY)}`),
      );
    }
    if (!isMoneyMinor(line.unitPriceMinor)) {
      return err(
        invalid(
          'proposal',
          `${field}.unitPriceMinor`,
          `unit price must be whole minor units from 0 to ${String(MAX_MONEY_MINOR)}`,
        ),
      );
    }
    const lineTotal = line.quantity * line.unitPriceMinor;
    if (!isMoneyMinor(lineTotal)) {
      return err(invalid('proposal', `${field}.unitPriceMinor`, 'the line total is too large'));
    }
    out.push({
      description: description.value,
      quantity: line.quantity,
      unitPriceMinor: line.unitPriceMinor,
      lineTotalMinor: lineTotal,
    });
  }
  return ok(out);
}

/** Days from one `YYYY-MM-DD` to another. */
function daysBetween(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
}

/**
 * Checks a proposal and computes its totals:
 * - 1–50 lines, each with a description, a whole quantity 1–10,000 and a unit price;
 * - a discount from 0 up to the subtotal (a proposal never totals below zero);
 * - a VAT rate in basis points, 0–3,000, Thai 7% (700) when left out;
 * - valid until a real date from today (Bangkok) to a year ahead;
 * - a title and a Markdown body within their caps.
 */
export function validateProposal(input: ProposalInput, now: Date): Result<ValidProposal, AppError> {
  const title = requiredText('proposal', 'title', input.title, MAX_PROPOSAL_TITLE_CHARS);
  if (!title.ok) return title;
  const lines = validateLines(input.lines);
  if (!lines.ok) return lines;
  const discount = input.discountMinor ?? 0;
  const vatRate = input.vatRateBp ?? THAI_VAT_RATE_BP;
  if (!Number.isInteger(vatRate) || vatRate < 0 || vatRate > MAX_VAT_RATE_BP) {
    return err(invalid('proposal', 'vatRateBp', 'VAT rate must be 0–3,000 basis points'));
  }
  const subtotal = computeTotals(lines.value, 0, 0).subtotalMinor;
  if (!isMoneyMinor(subtotal)) {
    return err(invalid('proposal', 'lines', 'the subtotal is too large'));
  }
  if (!isMoneyMinor(discount) || discount > subtotal) {
    return err(
      invalid('proposal', 'discountMinor', 'discount must be whole minor units up to the subtotal'),
    );
  }
  const validUntil = input.validUntil.trim();
  const today = bangkokDate(now);
  if (!isCalendarDate(validUntil)) {
    return err(invalid('proposal', 'validUntil', 'valid until must be YYYY-MM-DD'));
  }
  const days = daysBetween(today, validUntil);
  if (days < 0 || days > MAX_VALIDITY_DAYS) {
    return err(invalid('proposal', 'validUntil', 'valid until must be from today to a year ahead'));
  }
  const body = input.bodyMarkdown.trim();
  if (body === '' || charLength(body) > MAX_PROPOSAL_BODY_CHARS) {
    return err(
      invalid(
        'proposal',
        'bodyMarkdown',
        `body must be 1–${String(MAX_PROPOSAL_BODY_CHARS)} characters`,
      ),
    );
  }
  return ok({
    title: title.value,
    lines: lines.value,
    validUntil,
    bodyMarkdown: body,
    ...computeTotals(lines.value, discount, vatRate),
  });
}

/** A quote past its validity date is not approved or sent: draft a new one with today's terms. */
export function ensureStillValid(
  proposal: Pick<Proposal, 'validUntil'>,
  now: Date,
): Result<void, AppError> {
  return proposal.validUntil < bangkokDate(now)
    ? err(
        new AppError('CONFLICT', 'The proposal is past its validity date', {
          details: { reason: 'proposal_expired', validUntil: proposal.validUntil },
        }),
      )
    : ok(undefined);
}

/** sent → accepted or declined: the client's answer, recorded by a person. */
export function recordOutcome(
  proposal: Proposal,
  outcome: ProposalOutcome,
  now: Date,
): Result<Proposal, AppError> {
  if (proposal.status !== 'sent') {
    return err(
      new AppError(
        'CONFLICT',
        `Cannot record an outcome for a proposal that is ${proposal.status}`,
        {
          details: { status: proposal.status },
        },
      ),
    );
  }
  return ok({ ...proposal, status: outcome, outcomeAt: now, updatedAt: now });
}
