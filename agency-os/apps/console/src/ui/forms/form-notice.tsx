import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';

/** The outcome of the last submit, announced to screen readers. */
export function FormNotice({ state }: { readonly state: { readonly status: string } }): ReactNode {
  if (state.status === 'error') {
    const { message } = state as Extract<FormState, { status: 'error' }>;
    return (
      <p role="alert" className="rounded-md bg-bad-soft px-3 py-2 text-sm text-bad">
        {message}
      </p>
    );
  }
  if (state.status === 'success') {
    const { message } = state as Extract<FormState, { status: 'success' }>;
    return (
      <p role="status" className="rounded-md bg-ok-soft px-3 py-2 text-sm text-ok">
        {message}
      </p>
    );
  }
  return null;
}
