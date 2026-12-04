import {
  BUSINESS_MODELS,
  CLAIM_PACKS,
  parseBusinessModel,
  type BusinessModel,
  type ClaimPack,
} from '@agency-os/onboarding/contract';
import { AppError, err, ok, type Result } from '@agency-os/kernel';

/** How a brand sells, once a person set it (ADR 0049). */
export interface BusinessModelSetting {
  readonly businessModel: BusinessModel;
  readonly claimPacks: readonly ClaimPack[];
}

/** A business model as a person or a chat sends it: untrusted. */
export interface BusinessModelInput {
  readonly businessModel: string;
  readonly claimPacks: readonly string[];
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid business model: ${message}`, {
    details: { field },
  });
}

/**
 * Checks a business model and its claim packs against the closed lists (ADR 0049). Claim packs
 * are kept once each, in catalogue order; an empty list means none applies.
 */
export function validateBusinessModel(
  input: BusinessModelInput,
): Result<BusinessModelSetting, AppError> {
  const businessModel = parseBusinessModel(input.businessModel);
  if (businessModel === undefined) {
    return err(invalid('businessModel', `one of ${BUSINESS_MODELS.join(', ')}`));
  }
  const unknown = input.claimPacks.filter(
    (pack) => !(CLAIM_PACKS as readonly string[]).includes(pack),
  );
  if (unknown.length > 0) {
    return err(invalid('claimPacks', `each one of ${CLAIM_PACKS.join(', ')}`));
  }
  return ok({
    businessModel,
    claimPacks: CLAIM_PACKS.filter((pack) => input.claimPacks.includes(pack)),
  });
}
