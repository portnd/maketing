'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { Button, describedBy, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/** Approve or reject a pending request; the API accepts exactly one decision. */
export function DecisionForm({
  action,
  approvalId,
}: {
  readonly action: FormAction<FormState>;
  readonly approvalId: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const noteId = `decision-note-${approvalId}`;
  const noteError = fieldError(state, 'note');
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-2" noValidate>
      <label htmlFor={noteId} className="block text-sm font-medium text-slate-800">
        หมายเหตุ (ถ้ามี)
      </label>
      <textarea
        id={noteId}
        name="note"
        rows={2}
        maxLength={2000}
        className={INPUT_CLASS}
        {...describedBy(noteId, noteError)}
      />
      {noteError === undefined ? null : (
        <p id={`${noteId}-error`} className="text-xs text-red-700">
          {noteError}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" name="decision" value="approve" disabled={pending}>
          อนุมัติ
        </Button>
        <Button type="submit" name="decision" value="reject" variant="secondary" disabled={pending}>
          ไม่อนุมัติ
        </Button>
      </div>
      <FormNotice state={state} />
    </form>
  );
}
