import { parseServiceAccountKey, type ServiceAccountKey } from '@agency-os/analytics';
import { AppError, err, ok, type Result } from '@agency-os/kernel';
import type { WorkerConfig } from './config.js';

type GoogleKeyConfig = Pick<
  WorkerConfig,
  'GOOGLE_SERVICE_ACCOUNT_KEY' | 'GOOGLE_SERVICE_ACCOUNT_KEY_FILE'
>;

/** Reads a whole file as UTF-8; injected so the loader is testable without a disk. */
export type ReadTextFile = (path: string) => string;

/**
 * The agency's Google service account key (ADR 0028 §3), from the environment or from a
 * read-only mounted file. A file is preferred where the platform mounts secrets (stage 0:
 * a Compose secret): the multi-line JSON never sits in an environment variable.
 *
 * `undefined` means no key is configured (Google syncs fail closed). A configured key that
 * cannot be read or is not a service account key is an error, so the worker refuses to
 * start rather than silently running without Google. Errors name the path, never the
 * file's contents.
 */
export function loadGoogleServiceAccountKey(
  config: GoogleKeyConfig,
  readTextFile: ReadTextFile,
): Result<ServiceAccountKey | undefined, AppError> {
  if (config.GOOGLE_SERVICE_ACCOUNT_KEY !== undefined) {
    return parseServiceAccountKey(config.GOOGLE_SERVICE_ACCOUNT_KEY.reveal());
  }
  const path = config.GOOGLE_SERVICE_ACCOUNT_KEY_FILE;
  if (path === undefined) return ok(undefined);
  let contents: string;
  try {
    contents = readTextFile(path);
  } catch (cause) {
    const code = (cause as { code?: unknown } | null)?.code;
    return err(
      new AppError('CONFIG_INVALID', 'The Google service account key file cannot be read', {
        details: { path, reason: typeof code === 'string' ? code : 'unknown' },
      }),
    );
  }
  const parsed = parseServiceAccountKey(contents);
  if (!parsed.ok) {
    return err(
      new AppError('CONFIG_INVALID', parsed.error.message, {
        details: { ...parsed.error.details, path },
      }),
    );
  }
  return parsed;
}
