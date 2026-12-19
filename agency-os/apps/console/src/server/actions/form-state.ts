import type { z } from 'zod';
import { ApiProblem, problemMessage } from '../api/problem';

/** What a form shows after its action ran. Serialized to the browser: keep it small and safe. */
export type FormState =
  | { readonly status: 'idle' }
  | {
      readonly status: 'error';
      readonly message: string;
      readonly fieldErrors?: Readonly<Record<string, string>>;
    }
  | { readonly status: 'success'; readonly message: string };

export const IDLE: FormState = { status: 'idle' };

/** When the API could not be reached, or failed in a way that has no message of its own. */
export const UNREACHABLE = 'ไม่สามารถติดต่อระบบได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง';
const INVALID = 'กรุณาตรวจสอบข้อมูลที่กรอก';

/** Turns a failed schema parse into per-field Thai messages (the schema carries them). */
export function invalidForm(error: z.ZodError): FormState {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.map(String).join('.');
    const field = path === '' ? 'form' : path;
    fieldErrors[field] ??= issue.message;
  }
  return { status: 'error', message: INVALID, fieldErrors };
}

/**
 * Runs an API call for a form. API refusals become their Thai message; anything else (the API
 * unreachable, a bug) becomes a generic message, never the error's own text.
 */
export async function attempt(
  call: () => Promise<void>,
  successMessage: string,
): Promise<FormState> {
  try {
    await call();
    return { status: 'success', message: successMessage };
  } catch (error) {
    if (error instanceof ApiProblem) return { status: 'error', message: problemMessage(error) };
    return { status: 'error', message: UNREACHABLE };
  }
}

/** Reads a text field; absent and non-text values read as the empty string. */
export function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
}
