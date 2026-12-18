import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { charLength } from './content-item.js';

/**
 * What a piece is going to be, written down before anything is drawn (ADR 0058). Without it a
 * worker lays words over a photo and calls it done; with it the idea can be judged, and no two
 * pieces of a brand come out of one mould.
 */

/**
 * How a piece looks and moves. Pieces may share a part or two; a piece that shares most of them
 * with one recent piece is the same template again (founder, 18 Dec 2026: vary, not never repeat).
 */
export const LOOK_PARTS = ['ground', 'typeface', 'motion', 'opening'] as const;
export type LookPart = (typeof LOOK_PARTS)[number];
export type PieceLook = Readonly<Record<LookPart, string>>;

export interface PlanFact {
  readonly says: string;
  /** Where the brand confirmed it. */
  readonly source: string;
}

export interface ProductionPlan {
  /**
   * The kind of piece, such as a thing from life, the work up close or a list of tips. The best
   * format for the market is not settled yet; naming it lets results show which one works.
   */
  readonly format: string;
  /** The one thing a stranger remembers. */
  readonly message: string;
  /** The everyday thing that already says it, and what one sees. */
  readonly idea: string;
  /** The other directions, each with why it lost. */
  readonly rejected: readonly string[];
  readonly look: PieceLook;
  /** The pictures and footage it uses, and where each comes from. */
  readonly material: readonly string[];
  /** Every price, place and claim the piece states; empty when it states none. */
  readonly facts: readonly PlanFact[];
}

export const MAX_PLAN_FORMAT_CHARS = 80;
export const MAX_PLAN_MESSAGE_CHARS = 200;
export const MAX_PLAN_IDEA_CHARS = 1_000;
export const MAX_PLAN_LINE_CHARS = 300;
export const MIN_PLAN_REJECTED = 2;
export const MAX_PLAN_LINES = 12;
/** How many earlier pieces a new one must differ from. */
export const RECENT_LOOKS = 9;
/** How many look parts a new piece may not share with any one of them. */
export const MAX_SHARED_LOOK_PARTS = 3;

const invalid = (field: string, message: string): AppError =>
  new AppError('VALIDATION_FAILED', `Invalid plan: ${message}`, {
    details: { field, reason: 'plan_incomplete' },
  });

/** Hue in degrees, lightness 0 to 1; `grey` when there is hardly any colour. */
function colour(hex: string): { grey: boolean; hue: number; light: number } {
  const channel = (at: number) => parseInt(hex.slice(at, at + 2), 16) / 255;
  const [r, g, b] = [channel(1), channel(3), channel(5)];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const spread = max - min;
  const light = (max + min) / 2;
  if (spread < 0.12) return { grey: true, hue: 0, light };
  const turn =
    max === r
      ? ((g - b) / spread + 6) % 6
      : max === g
        ? (b - r) / spread + 2
        : (r - g) / spread + 4;
  return { grey: false, hue: turn * 60, light };
}

/** Whether two grounds look like one colour when the pieces stand side by side. */
export function groundsAlike(one: string, other: string): boolean {
  const a = colour(one);
  const b = colour(other);
  if (a.grey !== b.grey) return false;
  if (a.grey) return Math.abs(a.light - b.light) < 0.15;
  const turn = Math.abs(a.hue - b.hue);
  return Math.min(turn, 360 - turn) < 18 && Math.abs(a.light - b.light) < 0.2;
}

/**
 * The look parts a brand keeps the same on every piece, from its workshop's brand.json
 * (`look.kept`). A brand with a locked look varies inside it; nothing kept when the file says
 * nothing or cannot be read.
 */
export function keptLookOf(brandJson: string): LookPart[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(brandJson);
  } catch {
    return [];
  }
  const look: unknown =
    typeof parsed === 'object' && parsed !== null ? (parsed as { look?: unknown }).look : undefined;
  const kept: unknown =
    typeof look === 'object' && look !== null ? (look as { kept?: unknown }).kept : undefined;
  if (!Array.isArray(kept)) return [];
  return LOOK_PARTS.filter((part) => kept.includes(part));
}

const plain = (value: string) => value.trim().toLowerCase();
const same = (part: LookPart, one: string, other: string): boolean =>
  part === 'ground' ? groundsAlike(one, other) : plain(one) === plain(other);

/**
 * The plan, tidied, or what is wrong with it: `plan_incomplete` names the field, and
 * `look_repeats` names the parts it shares with an earlier piece that shares most of its look.
 * Parts the brand keeps are not compared; the others must not all repeat.
 */
export function createPlan(
  input: ProductionPlan,
  earlier: readonly PieceLook[],
  kept: readonly LookPart[] = [],
): Result<ProductionPlan, AppError> {
  const bad = (text: string, max: number) => text === '' || charLength(text) > max;
  const trimmed = (lines: readonly string[]) => lines.map((line) => line.trim());
  const format = input.format.trim().toLowerCase();
  const message = input.message.trim();
  const idea = input.idea.trim();
  const rejected = trimmed(input.rejected);
  const material = trimmed(input.material);
  const facts = input.facts.map(({ says, source }) => ({
    says: says.trim(),
    source: source.trim(),
  }));
  const look: PieceLook = {
    ground: input.look.ground.trim().toLowerCase(),
    typeface: input.look.typeface.trim(),
    motion: input.look.motion.trim(),
    opening: input.look.opening.trim(),
  };
  if (bad(format, MAX_PLAN_FORMAT_CHARS)) return err(invalid('format', 'name the format'));
  if (bad(message, MAX_PLAN_MESSAGE_CHARS)) return err(invalid('message', 'say one thing'));
  if (bad(idea, MAX_PLAN_IDEA_CHARS)) return err(invalid('idea', 'say what one sees'));
  if (rejected.length < MIN_PLAN_REJECTED) {
    return err(invalid('rejected', 'think of at least three directions and say why two lost'));
  }
  if (material.length === 0) return err(invalid('material', 'name the pictures it uses'));
  const lines: readonly (readonly [string, readonly string[]])[] = [
    ['rejected', rejected],
    ['material', material],
    ['facts', facts.flatMap(({ says, source }) => [says, source])],
  ];
  for (const [field, values] of lines) {
    const most = field === 'facts' ? MAX_PLAN_LINES * 2 : MAX_PLAN_LINES;
    if (values.length > most || values.some((line) => bad(line, MAX_PLAN_LINE_CHARS))) {
      return err(invalid(field, `at most ${String(MAX_PLAN_LINES)} short lines, none empty`));
    }
  }
  if (!/^#[0-9a-f]{6}$/.test(look.ground)) {
    return err(invalid('look.ground', 'the main ground colour as #rrggbb'));
  }
  for (const part of LOOK_PARTS) {
    if (bad(look[part], MAX_PLAN_LINE_CHARS)) return err(invalid(`look.${part}`, 'name it'));
  }
  const varied = LOOK_PARTS.filter((part) => !kept.includes(part));
  const most = Math.min(MAX_SHARED_LOOK_PARTS, varied.length);
  for (const piece of most === 0 ? [] : earlier) {
    const shared = varied.filter((part) => same(part, look[part], piece[part]));
    if (shared.length >= most) {
      return err(
        new AppError(
          'CONFLICT',
          `An earlier piece of the brand has the same ${shared.join(', ')}`,
          {
            details: { reason: 'look_repeats', field: 'look', parts: shared.join(',') },
          },
        ),
      );
    }
  }
  return ok({ format, message, idea, rejected, look, material, facts });
}
