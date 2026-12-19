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
    world: 'cut',
    ready: true,
  },
  {
    id: 'doodle-room',
    label: 'Doodle Room (ห้องวาดมือ)',
    name: 'Doodle Room',
    world: 'doodle',
    ready: true,
  },
  {
    id: 'cover-story',
    label: 'Cover Story (ปกนิตยสาร)',
    name: 'Cover Story',
    world: 'cover',
    ready: true,
  },
  {
    id: 'swatch-deck',
    label: 'Swatch Deck (การ์ดเฉดสี)',
    name: 'Swatch Deck',
    world: 'swatch',
    ready: true,
  },
  {
    id: 'photo-pinboard',
    label: 'Photo Pinboard (บอร์ดรูปโพลารอยด์)',
    name: 'Photo Pinboard',
    world: 'pinboard',
    ready: true,
  },
  {
    id: 'grid-reveal',
    label: 'Grid Reveal (ตารางเปิดทีละช่อง)',
    name: 'Grid Reveal',
    world: 'grid',
    ready: true,
  },
  {
    id: 'type-beat',
    label: 'Type Beat (ตัวหนังสือตามจังหวะ)',
    name: 'Type Beat',
    world: 'type',
    ready: true,
  },
  {
    id: 'chat-bubble',
    label: 'Chat Bubble (แชทกับร้าน)',
    name: 'Chat Bubble',
    world: 'chat',
    ready: true,
  },
  {
    id: 'film-strip',
    label: 'Film Strip (แถบฟิล์ม)',
    name: 'Film Strip',
    world: 'filmstrip',
    ready: true,
  },
] as const satisfies readonly {
  /** Lower case words joined by hyphens: the database checks the shape. */
  readonly id: string;
  /** What the console shows, in Thai. */
  readonly label: string;
  /** The short English name. */
  readonly name: string;
  /** The studio engine's house world that draws it (modules/studio/kit/engine/house.js). */
  readonly world: string;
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
/** Read as a plain flag: while every style is ready the list's type knows it, and a planned one
 * (ready: false) must still drop out without a change here. */
const canOrder = (style: { readonly ready: boolean }): boolean => style.ready;
export const READY_PRODUCTION_STYLES = PRODUCTION_STYLES.filter(
  (style): style is Extract<Style, { readonly ready: true }> => canOrder(style),
).map((style) => style.id);

/** The engine world for each style, for the worker's brief. */
export const STYLE_WORLDS: Readonly<Record<ProductionStyleId, string>> = Object.fromEntries(
  PRODUCTION_STYLES.map((style) => [style.id, style.world]),
) as Record<ProductionStyleId, string>;

/** The engine world that draws a style; undefined for a style the house does not know. */
export const styleWorld = (value: string): string | undefined =>
  PRODUCTION_STYLES.find((style) => style.id === value)?.world;

/** What a piece is made in when nobody said otherwise. */
export const DEFAULT_STYLE: ProductionStyle = 'cutout-poster';

/** `ready` is the styles that may be ordered now; a test passes a shorter list to plan one. */
const isReady = (value: string, ready: readonly ProductionStyle[]): value is ProductionStyle =>
  (ready as readonly string[]).includes(value);

/** `VALIDATION_FAILED` for a style the house does not know or cannot make yet. */
export function checkStyle(
  value: string,
  ready: readonly ProductionStyle[] = READY_PRODUCTION_STYLES,
): Result<ProductionStyle, AppError> {
  if (isReady(value, ready)) return ok(value);
  return err(
    new AppError('VALIDATION_FAILED', 'Pick a style that is ready', {
      details: { field: 'style', ready: [...ready] },
    }),
  );
}

/** The style to order a piece in again: its last order's while still ready, else the default. */
export const styleAgain = (
  last: ProductionStyleId | null | undefined,
  ready: readonly ProductionStyle[] = READY_PRODUCTION_STYLES,
): ProductionStyle => (typeof last === 'string' && isReady(last, ready) ? last : DEFAULT_STYLE);
