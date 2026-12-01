'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

export function CreateBrandForm({ action }: { readonly action: FormAction<FormState> }): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const nameError = fieldError(state, 'name');
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <Field id="brand-name" label="ชื่อแบรนด์" error={nameError}>
        <input
          id="brand-name"
          name="name"
          required
          maxLength={200}
          className={INPUT_CLASS}
          {...describedBy('brand-name', nameError)}
        />
      </Field>
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังสร้าง…' : 'สร้างแบรนด์'}
      </Button>
    </form>
  );
}
