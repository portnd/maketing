import { AppError, err, ok, type Result } from '@agency-os/kernel';

/**
 * How a piece is arranged and paced, whatever the brand. The brand's colours and fonts are its
 * brand kit; a template is an approved story inside one style. The list lives here, not in the
 * database, so a new style needs no migration.
 */
export const PRODUCTION_STYLES = [
  {
    id: 'cutout-poster',
    label: 'Cutout Poster (โปสเตอร์ตัดแปะ)',
    name: 'Cutout Poster',
    ready: true,
  },
  {
    id: 'doodle-room',
    label: 'Doodle Room (ห้องวาดมือ)',
    name: 'Doodle Room',
    ready: false,
  },
] as const satisfies readonly {
  /** Lower case words joined by hyphens: the database checks the shape. */
  readonly id: string;
  /** What the console shows, in Thai. */
  readonly label: string;
  /** The short English name. */
  readonly name: string;
  /** Only a ready style may be ordered. */
  readonly ready: boolean;
}[];

type Style = (typeof PRODUCTION_STYLES)[number];

/** Every style the house knows, ready or not; a job keeps the one it was ordered with. */
export type ProductionStyleId = Style['id'];
/** A style a piece may be ordered in now. */
export type ProductionStyle = Extract<Style, { readonly ready: true }>['id'];

export const PRODUCTION_STYLE_IDS: readonly ProductionStyleId[] = PRODUCTION_STYLES.map(
  (style) => style.id,
);
export const READY_PRODUCTION_STYLES = PRODUCTION_STYLES.filter(
  (style): style is Extract<Style, { readonly ready: true }> => style.ready,
).map((style) => style.id);

/** What a piece is made in when nobody said otherwise. */
export const DEFAULT_STYLE: ProductionStyle = 'cutout-poster';

const isReady = (value: string): value is ProductionStyle =>
  (READY_PRODUCTION_STYLES as readonly string[]).includes(value);

/** `VALIDATION_FAILED` for a style the house does not know or cannot make yet. */
export function checkStyle(value: string): Result<ProductionStyle, AppError> {
  if (isReady(value)) return ok(value);
  return err(
    new AppError('VALIDATION_FAILED', 'Pick a style that is ready', {
      details: { field: 'style', ready: [...READY_PRODUCTION_STYLES] },
    }),
  );
}

/** The style to order a piece in again: its last order's while still ready, else the default. */
export const styleAgain = (last: ProductionStyleId | null | undefined): ProductionStyle =>
  typeof last === 'string' && isReady(last) ? last : DEFAULT_STYLE;
