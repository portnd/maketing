'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { Button } from '../components';
import { FormNotice } from './form-notice';
import { useActionForm, type FormAction } from './use-action-form';

/** A one-button form for an action that takes no input (approve, start a job). */
export function ActionButton({
  action,
  label,
  pendingLabel,
  explanation,
}: {
  readonly action: FormAction<FormState>;
  readonly label: string;
  readonly pendingLabel: string;
  readonly explanation?: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-2">
      {explanation === undefined ? null : <p className="text-sm text-slate-600">{explanation}</p>}
      <Button type="submit" disabled={pending}>
        {pending ? pendingLabel : label}
      </Button>
      <FormNotice state={state} />
    </form>
  );
}
