'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { Button, type ButtonProps } from '../components';
import { FormNotice } from './form-notice';
import { useActionForm, type FormAction } from './use-action-form';

/** A one-button form for an action that takes no input (approve, start a job). */
export function ActionButton({
  action,
  label,
  pendingLabel,
  explanation,
  variant = 'primary',
}: {
  readonly action: FormAction<FormState>;
  readonly label: string;
  readonly pendingLabel: string;
  readonly explanation?: string;
  readonly variant?: ButtonProps['variant'];
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-2">
      {explanation === undefined ? null : <p className="text-sm text-slate-600">{explanation}</p>}
      <Button type="submit" variant={variant} disabled={pending}>
        {pending ? pendingLabel : label}
      </Button>
      <FormNotice state={state} />
    </form>
  );
}
