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
  token,
}: {
  readonly action: FormAction<FormState>;
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly submitLabel: string;
  /** A secret to send with the account (Meta's System User token): never shown, never kept. */
  readonly token?: { readonly id: string; readonly label: string; readonly hint: string };
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const propertyError = fieldError(state, 'property');
  const tokenError = fieldError(state, 'accessToken');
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
      {token === undefined ? null : (
        <Field id={token.id} label={token.label} hint={token.hint} error={tokenError}>
          <input
            id={token.id}
            name="accessToken"
            type="password"
            required
            maxLength={1024}
            autoComplete="off"
            spellCheck={false}
            className={INPUT_CLASS}
            {...describedBy(token.id, tokenError)}
          />
        </Field>
      )}
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังเชื่อม…' : submitLabel}
      </Button>
    </form>
  );
}
