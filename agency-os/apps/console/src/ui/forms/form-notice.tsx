import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';

/** The outcome of the last submit, announced to screen readers. */
export function FormNotice({ state }: { readonly state: { readonly status: string } }): ReactNode {
  if (state.status === 'error') {
    const { message } = state as Extract<FormState, { status: 'error' }>;
    return (
      <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
        {message}
      </p>
    );
  }
  if (state.status === 'success') {
    const { message } = state as Extract<FormState, { status: 'success' }>;
    return (
      <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
        {message}
      </p>
    );
  }
  return null;
}
