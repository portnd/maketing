import { AppError, err, ok, type Result } from '@agency-os/kernel';

/**
 * What a brand can switch on besides the core menus (ADR 0056). Switching one off hides it and
 * keeps its data; it grants nothing: permissions still decide who may open it.
 */
export const BRAND_TOOLS = ['booking', 'pipeline', 'ads'] as const;
export type BrandTool = (typeof BRAND_TOOLS)[number];

/** Checks untrusted names against the closed list; kept once each, in catalogue order. */
export function validateBrandTools(
  input: readonly string[],
): Result<readonly BrandTool[], AppError> {
  if (!input.every((name) => (BRAND_TOOLS as readonly string[]).includes(name))) {
    return err(
      new AppError('VALIDATION_FAILED', `Invalid tools: each one of ${BRAND_TOOLS.join(', ')}`, {
        details: { field: 'tools' },
      }),
    );
  }
  return ok(BRAND_TOOLS.filter((tool) => input.includes(tool)));
}
