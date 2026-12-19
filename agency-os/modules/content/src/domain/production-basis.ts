import { AppError, err, ok, type Result } from '@agency-os/kernel';

/**
 * What a piece starts from: one of the brand's founder-approved templates (a story inside the
 * ordered style), or nothing at all. With `template`, the worker still makes the piece new when no
 * template fits the order's message: an order is never refused for want of a template.
 */
export const PRODUCTION_BASES = [
  {
    id: 'template',
    label: 'แม่แบบ',
    /** The short form for a line of status. */
    short: 'จากแม่แบบ',
    hint: 'ถ้าไม่มีแม่แบบที่เข้ากัน Claude จะสร้างใหม่',
  },
  {
    id: 'new',
    label: 'สร้างใหม่ทั้งหมด',
    short: 'สร้างใหม่',
    hint: null,
  },
] as const satisfies readonly {
  /** The database checks the value is one of these. */
  readonly id: string;
  /** What the console shows on the choice, in Thai. */
  readonly label: string;
  readonly short: string;
  /** Said under the choice, when it needs saying. */
  readonly hint: string | null;
}[];

export type ProductionBasis = (typeof PRODUCTION_BASES)[number]['id'];

export const PRODUCTION_BASIS_IDS: readonly ProductionBasis[] = PRODUCTION_BASES.map(
  (basis) => basis.id,
);

/** What a piece starts from when nobody said otherwise: the approved templates are the fast path. */
export const DEFAULT_BASIS: ProductionBasis = 'template';

const isBasis = (value: string): value is ProductionBasis =>
  (PRODUCTION_BASIS_IDS as readonly string[]).includes(value);

/** `VALIDATION_FAILED` for a starting point the house does not know. */
export function checkBasis(value: string): Result<ProductionBasis, AppError> {
  if (isBasis(value)) return ok(value);
  return err(
    new AppError('VALIDATION_FAILED', 'Pick what the piece starts from', {
      details: { field: 'basis', allowed: [...PRODUCTION_BASIS_IDS] },
    }),
  );
}

/** What to order a piece from again: its last order's, else the default. */
export const basisAgain = (last: ProductionBasis | null | undefined): ProductionBasis =>
  last ?? DEFAULT_BASIS;
