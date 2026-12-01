/**
 * Detects degenerate model output: a short stretch of text repeated back to back, such as
 * ".ค่ะ.ค่ะ.ค่ะ.ค่ะ…". A schema cannot catch this: the output is well formed and within length
 * limits, yet it is not something a person should ever see. The runtime rejects it as
 * MODEL_OUTPUT_INVALID (retryable), the same as truncated output.
 *
 * The check is a periodicity scan, not a regular expression: for each candidate unit length
 * `u` it counts consecutive positions where `text[i] === text[i + u]`. A run of `r` such
 * positions is a substring of length `r + u` that repeats every `u` code units. Cost is
 * O(n × MAX_UNIT) with no backtracking, so hostile or very long output cannot make it slow.
 */

/** Shortest repeating unit considered. Single characters are covered by unit 2 ("……" has period 2 too). */
export const MIN_REPETITION_UNIT = 2;
/** Longest repeating unit considered, in UTF-16 code units. */
export const MAX_REPETITION_UNIT = 40;
/** A unit must appear at least this many times in a row… */
export const MIN_REPEATS = 8;
/** …and the repeated stretch must be at least this long, so short runs like "5555" never trip it. */
export const MIN_REPEATED_SPAN = 24;
/** Stops walking pathological nesting; real agent outputs are a few levels deep. */
export const MAX_SCAN_DEPTH = 32;

/** A unit counts only if it holds a letter or digit in any script. */
const WORDLIKE = /[\p{L}\p{N}]/u;

export interface Repetition {
  /** Length of the repeating unit in UTF-16 code units. */
  readonly unitLength: number;
  /** How many whole times the unit repeats back to back. */
  readonly repeats: number;
  /** Offset where the repeated stretch starts. */
  readonly offset: number;
}

/** Returns the first degenerate repetition in `text`, or undefined when there is none. */
export function findRepetition(text: string): Repetition | undefined {
  for (let unit = MIN_REPETITION_UNIT; unit <= MAX_REPETITION_UNIT; unit += 1) {
    let run = 0;
    let decorative = false;
    for (let index = 0; index + unit < text.length; index += 1) {
      if (text.charCodeAt(index) !== text.charCodeAt(index + unit)) {
        run = 0;
        decorative = false;
        continue;
      }
      run += 1;
      const span = run + unit;
      if (decorative || span < MIN_REPEATED_SPAN || span < unit * MIN_REPEATS) continue;
      const offset = index + 1 - run;
      if (!WORDLIKE.test(text.slice(offset, offset + unit))) {
        // Rules, separators and emoji rows ("-----", "✨✨✨✨") are layout, not a stuck model.
        decorative = true;
        continue;
      }
      // Follow the stretch to its end so the finding reports how far the loop went.
      let end = index + 1;
      while (end + unit < text.length && text.charCodeAt(end) === text.charCodeAt(end + unit)) {
        end += 1;
      }
      return { unitLength: unit, repeats: Math.floor((end - offset + unit) / unit), offset };
    }
  }
  return undefined;
}

export interface RepetitionFinding extends Repetition {
  /** Where in the output the text sits, e.g. `handoffReason` or `findings.0.quote`. */
  readonly path: string;
}

/**
 * Walks every string in a model output (plain text or a parsed object) and returns the first
 * degenerate repetition with its path. Only keys and array indexes go into the path, never
 * output text, so the finding is safe to log.
 */
export function findRepetitionInOutput(value: unknown): RepetitionFinding | undefined {
  return walk(value, '', 0);
}

function walk(value: unknown, path: string, depth: number): RepetitionFinding | undefined {
  if (typeof value === 'string') {
    const found = findRepetition(value);
    return found === undefined ? undefined : { ...found, path };
  }
  if (depth >= MAX_SCAN_DEPTH || typeof value !== 'object' || value === null) return undefined;
  const entries: [string, unknown][] = Array.isArray(value)
    ? value.map((item, index): [string, unknown] => [String(index), item])
    : Object.entries(value);
  for (const [key, item] of entries) {
    const found = walk(item, path === '' ? key : `${path}.${key}`, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}
