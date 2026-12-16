import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ApiError } from './api.js';

/** What the caller sees when the API refuses: a short reason, never a stack or a body. */
export function failure(error: unknown): CallToolResult {
  if (error instanceof ApiError) {
    const reason =
      error.status === 401
        ? 'the sign-in has expired; reconnect the Agency OS connector'
        : error.status === 403
          ? 'your role in this workspace does not allow this'
          : error.status === 404
            ? 'no such workspace, brand, document, profile, booking, pipeline record or content item for your account'
            : error.status === 400
              ? error.paths.length === 0
                ? 'the arguments were rejected'
                : `the arguments were rejected at ${error.paths.join(', ')}`
              : error.status === 409
                ? 'this conflicts with the current state; read it again and retry'
                : error.status === 429
                  ? 'too many requests; try again in a minute'
                  : error.code === 'CONFIG_INVALID'
                    ? 'this feature is not set up on the server'
                    : 'the Agency OS API could not answer';
    return {
      isError: true,
      content: [{ type: 'text', text: `Agency OS: ${reason} (${error.code}).` }],
    };
  }
  return { isError: true, content: [{ type: 'text', text: 'Agency OS could not be reached.' }] };
}

export function result(structured: Record<string, unknown>): CallToolResult {
  return {
    structuredContent: structured,
    content: [{ type: 'text', text: JSON.stringify(structured) }],
  };
}

/**
 * Runs one tool's work: its structured result, or a short refusal. A tool that knows what a 409
 * means for it passes `conflict`, its own explanation (or a function of the API's machine reason);
 * every other refusal gets the shared one.
 */
export async function run<T extends Record<string, unknown>>(
  work: () => Promise<T>,
  conflict?: string | ((reason: string | undefined) => string | undefined),
): Promise<CallToolResult> {
  try {
    return result(await work());
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      const why = typeof conflict === 'function' ? conflict(error.reason) : conflict;
      if (why !== undefined) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Agency OS: ${why} (CONFLICT).` }],
        };
      }
    }
    return failure(error);
  }
}

/** A refusal decided here, before any API call (a state guard or a limit the schema cannot say). */
export function refusal(reason: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: `Agency OS: ${reason}.` }] };
}
