'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/** One provider account to connect: the label, hint and button differ per provider. */
export function AddConnectionForm({
  action,
  id,
  label,
  hint,
  submitLabel,
}: {
  readonly action: FormAction<FormState>;
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly submitLabel: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const propertyError = fieldError(state, 'property');
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <Field id={id} label={label} hint={hint} error={propertyError}>
        <input
          id={id}
          name="property"
          required
          maxLength={500}
          className={INPUT_CLASS}
          {...describedBy(id, propertyError)}
        />
      </Field>
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังเชื่อม…' : submitLabel}
      </Button>
    </form>
  );
}
