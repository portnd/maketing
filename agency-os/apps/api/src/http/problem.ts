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
  /** A machine reason for a client error a caller can act on, e.g. `insufficient_evidence`. */
  details: z.object({ reason: z.string() }).optional(),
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

const MAX_REASON_CHARS = 64;
const isReasonChar = (char: string) => (char >= 'a' && char <= 'z') || char === '_';

/**
 * The reason code of a client error, when it is one: AppError details are safe to expose by
 * contract, and only a short snake_case code is passed on (never free text, ids or other fields),
 * so a caller such as the MCP server can explain a refusal (ADR 0040).
 */
function publicReason(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_REASON_CHARS) {
    return undefined;
  }
  return Array.from(value).every(isReasonChar) ? value : undefined;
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
    const reason = error.httpStatus < 500 ? publicReason(error.details?.['reason']) : undefined;
    return {
      problem: {
        ...problemFor(error.code, requestId),
        ...(reason !== undefined && { details: { reason } }),
      },
      logAsError: error.httpStatus >= 500,
    };
  }
  const status = (error as { statusCode?: unknown }).statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    // Framework-level client errors: malformed JSON, body too large, unsupported media type…
    return { problem: problemFor(codeForStatus(status), requestId, status), logAsError: false };
  }
  return { problem: problemFor('INTERNAL', requestId), logAsError: true };
}
