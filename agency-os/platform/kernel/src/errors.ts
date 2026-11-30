/**
 * Central error catalog (ENGINEERING_STANDARDS §3). Every error that can cross a
 * boundary has a stable code, an HTTP status and a public, non-sensitive title.
 */
export interface ErrorDefinition {
  readonly httpStatus: number;
  readonly title: string;
}

export const ERROR_CATALOG = {
  VALIDATION_FAILED: { httpStatus: 400, title: 'The request is invalid.' },
  UNAUTHENTICATED: { httpStatus: 401, title: 'Authentication is required.' },
  FORBIDDEN: { httpStatus: 403, title: 'You do not have access to this resource.' },
  NOT_FOUND: { httpStatus: 404, title: 'The resource was not found.' },
  CONFLICT: { httpStatus: 409, title: 'The request conflicts with the current state.' },
  RATE_LIMITED: { httpStatus: 429, title: 'Too many requests.' },
  BUDGET_EXCEEDED: {
    httpStatus: 403,
    title: 'The spending limit for this tenant has been reached.',
  },
  /** The model declined the request (stop_reason: refusal) after any fallbacks. */
  MODEL_REFUSED: { httpStatus: 422, title: 'The request could not be completed by the model.' },
  /** The model's output was truncated or did not match the required structure. */
  MODEL_OUTPUT_INVALID: { httpStatus: 502, title: 'The model returned an unusable response.' },
  CONFIG_INVALID: { httpStatus: 500, title: 'The service is misconfigured.' },
  DEPENDENCY_UNAVAILABLE: { httpStatus: 503, title: 'A required dependency is unavailable.' },
  INTERNAL: { httpStatus: 500, title: 'An unexpected error occurred.' },
} as const satisfies Record<string, ErrorDefinition>;

export type ErrorCode = keyof typeof ERROR_CATALOG;

export type ErrorDetails = Readonly<Record<string, unknown>>;

export interface AppErrorOptions {
  readonly cause?: unknown;
  /** Safe-to-expose, structured context (never secrets or personal data). */
  readonly details?: ErrorDetails;
}

/**
 * An expected, classified failure. `message` is for operators/logs; clients only
 * ever see the catalog title, the code and `details`.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details: ErrorDetails | undefined;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.details = options.details;
  }

  get httpStatus(): number {
    return ERROR_CATALOG[this.code].httpStatus;
  }

  get title(): string {
    return ERROR_CATALOG[this.code].title;
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}
