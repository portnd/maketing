import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';

export const COST_CATEGORIES = ['llm', 'generation', 'platform_api', 'infrastructure'] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number];

export interface CostEntryInput {
  readonly tenantId: TenantId;
  readonly occurredAt: Date;
  readonly category: CostCategory;
  /** e.g. `anthropic`, `meta-ads` */
  readonly provider: string;
  /** e.g. `claude-sonnet-5-5` */
  readonly model?: string;
  /** Billable quantity, up to 6 decimal places (tokens, seconds, images…). */
  readonly quantity: number;
  /** e.g. `input_tokens`, `video_seconds` */
  readonly unit: string;
  /** Integer micro-units of `currency` (1 USD = 1 000 000). Sub-cent LLM prices stay exact. */
  readonly amountMicros: bigint;
  /** ISO 4217, e.g. `USD`. */
  readonly currency: string;
  /** What caused the spend: an agent run, a generated asset, … */
  readonly reference?: { readonly type: string; readonly id: string };
}

const MAX_BIGINT = 2n ** 63n - 1n;
const MAX_QUANTITY = 1e14;

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid cost entry: ${message}`, {
    details: { field },
  });
}

function hasAtMostSixDecimals(value: number): boolean {
  return (
    Math.abs(Math.round(value * 1e6) / 1e6 - value) < Number.EPSILON * Math.max(1, Math.abs(value))
  );
}

function withinLength(value: string, max: number): boolean {
  return value.length >= 1 && value.length <= max;
}

/** Mirrors the database CHECK constraints with precise errors. */
export function validateCostEntry(input: CostEntryInput): Result<CostEntryInput, AppError> {
  if (Number.isNaN(input.occurredAt.getTime())) {
    return err(invalid('occurredAt', 'occurredAt is not a valid date'));
  }
  if (!(COST_CATEGORIES as readonly string[]).includes(input.category)) {
    return err(invalid('category', 'unknown cost category'));
  }
  if (!withinLength(input.provider, 100)) {
    return err(invalid('provider', 'provider must be 1–100 characters'));
  }
  if (input.model !== undefined && !withinLength(input.model, 200)) {
    return err(invalid('model', 'model must be 1–200 characters'));
  }
  if (!Number.isFinite(input.quantity) || input.quantity < 0 || input.quantity > MAX_QUANTITY) {
    return err(invalid('quantity', 'quantity must be a finite, non-negative number'));
  }
  if (!hasAtMostSixDecimals(input.quantity)) {
    return err(invalid('quantity', 'quantity allows at most 6 decimal places'));
  }
  if (!withinLength(input.unit, 50)) {
    return err(invalid('unit', 'unit must be 1–50 characters'));
  }
  if (input.amountMicros < 0n || input.amountMicros > MAX_BIGINT) {
    return err(invalid('amountMicros', 'amount must be a non-negative 64-bit integer'));
  }
  if (!/^[A-Z]{3}$/.test(input.currency)) {
    return err(invalid('currency', 'currency must be an ISO 4217 code'));
  }
  if (
    input.reference !== undefined &&
    (!withinLength(input.reference.type, 100) || !withinLength(input.reference.id, 200))
  ) {
    return err(invalid('reference', 'reference type must be 1–100 and id 1–200 characters'));
  }
  return ok(input);
}
