import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { charLength } from './content-item.js';

/**
 * What a piece is going to be, written down before anything is drawn (ADR 0062). Without it a
 * worker lays words over a photo and calls it done; with it the idea can be judged before it is
 * made.
 */

/**
 * How a piece looks and moves, recorded with its plan. Pieces of a brand may share all of it: a
 * brand keeps its look (founder, 18 Dec 2026, ADR 0063), so no look is compared with another.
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

const invalid = (field: string, message: string): AppError =>
  new AppError('VALIDATION_FAILED', `Invalid plan: ${message}`, {
    details: { field, reason: 'plan_incomplete' },
  });

/** The plan, tidied, or what is wrong with it: `plan_incomplete` names the field. */
export function createPlan(input: ProductionPlan): Result<ProductionPlan, AppError> {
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
  return ok({ format, message, idea, rejected, look, material, facts });
}
