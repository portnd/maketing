import { ERROR_CATALOG, isAppError, type ErrorCode } from '@agency-os/kernel';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from 'fastify-type-provider-zod';
import { z } from 'zod';

/** RFC 9457 problem details, the single error shape the API ever returns. */
export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: z.string(),
  requestId: z.string(),
  issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});

export type Problem = z.infer<typeof problemSchema>;

export interface MappedError {
  readonly problem: Problem;
  /** Server-side failures are logged with full detail; client errors are not. */
  readonly logAsError: boolean;
}

function problemFor(code: ErrorCode, requestId: string, status?: number): Problem {
  return {
    type: `urn:agency-os:problem:${code.toLowerCase().replaceAll('_', '-')}`,
    title: ERROR_CATALOG[code].title,
    status: status ?? ERROR_CATALOG[code].httpStatus,
    code,
    requestId,
  };
}

function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case 401:
      return 'UNAUTHENTICATED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 429:
      return 'RATE_LIMITED';
    default:
      return 'VALIDATION_FAILED';
  }
}

/**
 * Maps any thrown value to a safe problem document. Internal messages, stack
 * traces and causes never reach the client.
 */
export function mapError(error: unknown, requestId: string): MappedError {
  if (typeof error !== 'object' || error === null) {
    // `throw "string"` or `throw null`: never trust it, never inspect it further.
    return { problem: problemFor('INTERNAL', requestId), logAsError: true };
  }
  if (hasZodFastifySchemaValidationErrors(error)) {
    return {
      problem: {
        ...problemFor('VALIDATION_FAILED', requestId),
        issues: error.validation.map((issue) => ({
          // Root-level issues (e.g. an array where an object was expected) have no field path.
          path: ['', '/'].includes(issue.instancePath)
            ? `(${error.validationContext ?? 'request'})`
            : issue.instancePath,
          message: issue.message ?? 'invalid',
        })),
      },
      logAsError: false,
    };
  }
  if (isResponseSerializationError(error)) {
    return { problem: problemFor('INTERNAL', requestId), logAsError: true };
  }
  if (isAppError(error)) {
    return { problem: problemFor(error.code, requestId), logAsError: error.httpStatus >= 500 };
  }
  const status = (error as { statusCode?: unknown }).statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    // Framework-level client errors: malformed JSON, body too large, unsupported media type…
    return { problem: problemFor(codeForStatus(status), requestId, status), logAsError: false };
  }
  return { problem: problemFor('INTERNAL', requestId), logAsError: true };
}
