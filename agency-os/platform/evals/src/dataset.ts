import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { z } from 'zod';

/** One golden case: an input, the expected outcome, and tags for per-slice scores. */
export interface EvalCase<I, E> {
  readonly id: string;
  readonly input: I;
  readonly expected: E;
  readonly tags: readonly string[];
}

const ID_FORMAT = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/**
 * Parses a JSON Lines golden dataset. Every line is one case validated against the suite's own
 * input and expected schemas; ids must be unique so reports can be compared across runs.
 * Blank lines and lines starting with `//` are ignored.
 */
export function parseDataset<I, E>(
  jsonl: string,
  schemas: { readonly input: z.ZodType<I>; readonly expected: z.ZodType<E> },
): Result<EvalCase<I, E>[], AppError> {
  const caseSchema = z.strictObject({
    id: z.string().regex(ID_FORMAT),
    input: schemas.input,
    expected: schemas.expected,
    tags: z.array(z.string().regex(ID_FORMAT)).max(10).default([]),
  });
  const cases: EvalCase<I, E>[] = [];
  const seen = new Set<string>();
  const lines = jsonl.split('\n');
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (line === '' || line.startsWith('//')) continue;
    const invalid = (reason: string) =>
      err(
        new AppError(
          'VALIDATION_FAILED',
          `Invalid eval dataset line ${String(index + 1)}: ${reason}`,
          {
            details: { line: index + 1 },
          },
        ),
      );
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      return invalid('not valid JSON');
    }
    const parsed = caseSchema.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return invalid(`${issue?.path.join('.') ?? ''} ${issue?.message ?? 'invalid'}`.trim());
    }
    if (seen.has(parsed.data.id)) return invalid(`duplicate id ${parsed.data.id}`);
    seen.add(parsed.data.id);
    cases.push(parsed.data);
  }
  return ok(cases);
}
