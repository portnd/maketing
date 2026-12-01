'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { ERASURE_REASONS } from '../../server/actions/inputs';
import { Button, describedBy, INPUT_CLASS } from '../components';
import { erasureReasonLabel } from '../labels';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/**
 * Erasing is permanent (PDPA): the document, its chunks and embeddings are deleted. The form
 * stays folded until opened, asks for the legal reason and says plainly that it cannot be undone.
 */
export function EraseDocumentForm({
  action,
  documentTitle,
  documentId,
}: {
  readonly action: FormAction<FormState>;
  readonly documentTitle: string;
  readonly documentId: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const reasonId = `erase-reason-${documentId}`;
  const reasonError = fieldError(state, 'reason');
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-sm text-red-700 hover:underline">
        ลบ
      </summary>
      <form
        ref={formRef}
        onSubmit={onSubmit}
        className="mt-3 space-y-3 rounded-md border border-red-200 bg-red-50 p-3"
        noValidate
      >
        <p className="text-sm text-red-900">
          ลบ &quot;{documentTitle}&quot; และข้อมูลที่ใช้ค้นหาทั้งหมดอย่างถาวร กู้คืนไม่ได้
        </p>
        <label htmlFor={reasonId} className="block text-sm font-medium text-slate-800">
          เหตุผลในการลบ
        </label>
        <select
          id={reasonId}
          name="reason"
          defaultValue=""
          className={INPUT_CLASS}
          {...describedBy(reasonId, reasonError)}
        >
          <option value="" disabled>
            เลือกเหตุผล
          </option>
          {ERASURE_REASONS.map((reason) => (
            <option key={reason} value={reason}>
              {erasureReasonLabel(reason)}
            </option>
          ))}
        </select>
        {reasonError === undefined ? null : (
          <p id={`${reasonId}-error`} className="text-xs text-red-700">
            {reasonError}
          </p>
        )}
        <FormNotice state={state} />
        <Button type="submit" variant="danger" disabled={pending}>
          {pending ? 'กำลังลบ…' : 'ยืนยันการลบถาวร'}
        </Button>
      </form>
    </details>
  );
}
