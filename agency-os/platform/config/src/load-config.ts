import { AppError, err, ok, type Result } from '@agency-os/kernel';
import type { z } from 'zod';

export type Environment = Readonly<Record<string, string | undefined>>;

export interface ConfigIssue {
  /** Environment variable (or nested path) that failed validation. */
  readonly path: string;
  readonly message: string;
}

/**
 * Validates the environment against a schema. On failure it reports *which*
 * variables are wrong and why, but never their values, so the error is safe to
 * log even when a secret was malformed.
 */
export function loadConfig<S extends z.ZodType>(
  schema: S,
  environment: Environment,
): Result<Readonly<z.output<S>>, AppError> {
  const parsed = schema.safeParse(environment);
  if (parsed.success) {
    return ok(Object.freeze(parsed.data));
  }

  const issues: ConfigIssue[] = parsed.error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.map(String).join('.') : '(root)',
    message: issue.message,
  }));

  return err(
    new AppError(
      'CONFIG_INVALID',
      `Invalid configuration: ${issues.map((i) => `${i.path} (${i.message})`).join('; ')}`,
      { details: { issues } },
    ),
  );
}

/** Snapshot of the process environment. The only sanctioned reader of `process.env`. */
export function readProcessEnvironment(): Environment {
  return { ...process.env };
}
