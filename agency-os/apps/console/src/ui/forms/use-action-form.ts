'use client';

import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  type RefObject,
  type SubmitEvent,
} from 'react';
import { IDLE, type FormState } from '../../server/actions/form-state';

export type FormAction<S> = (previous: S, form: FormData) => Promise<S>;

export interface ActionForm<S> {
  readonly state: Awaited<S>;
  readonly pending: boolean;
  readonly formRef: RefObject<HTMLFormElement | null>;
  readonly onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
}

/**
 * Submits a form to a Server Action without React's automatic reset, so a long document is not
 * lost when validation fails; the form is cleared only after a successful submit.
 */
export function useActionForm<S extends { readonly status: string } = FormState>(
  action: FormAction<S>,
  initial: Awaited<S> = IDLE as Awaited<S>,
  /** The status after which the form is cleared; null keeps what was typed. */
  resetOn: string | null = 'success',
): ActionForm<S> {
  const [state, dispatch, pending] = useActionState<S, FormData>(action, initial);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.status === resetOn) formRef.current?.reset();
  }, [state, resetOn]);

  function onSubmit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    // Include the clicked button's name and value (e.g. approve or reject), as a native submit
    // would.
    const { submitter } = event.nativeEvent;
    if (submitter instanceof HTMLButtonElement && submitter.name !== '') {
      form.append(submitter.name, submitter.value);
    }
    startTransition(() => {
      dispatch(form);
    });
  }

  return { state, pending, formRef, onSubmit };
}

/** The error message for one field, if the last submit rejected it. */
export function fieldError(state: { readonly status: string }, name: string): string | undefined {
  if (state.status !== 'error') return undefined;
  const errors = (state as Extract<FormState, { status: 'error' }>).fieldErrors;
  return errors?.[name];
}
