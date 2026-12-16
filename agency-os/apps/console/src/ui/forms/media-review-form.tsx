'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/** A person's own look at a post's files: it counts over the scores Claude gave (ADR 0054). */
export function MediaReviewForm({
  hasSound,
  action,
}: {
  readonly hasSound: boolean;
  readonly action: FormAction<FormState>;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const fixError = fieldError(state, 'fix');
  const heardError = fieldError(state, 'heard');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-3"
      aria-label="ตรวจคุณภาพสื่อ"
      noValidate
    >
      {hasSound ? (
        <div>
          <input type="hidden" name="hasSound" value="yes" />
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="heard" value="yes" />
            เปิดเสียงฟังจนจบแล้ว เพลงเข้ากับภาพและจังหวะไม่สะดุด
          </label>
          {heardError === undefined ? null : (
            <p role="alert" className="text-sm text-red-700">
              {heardError}
            </p>
          )}
        </div>
      ) : null}
      <Field
        id="media-review-fix"
        label="สิ่งที่ต้องแก้"
        hint="จำเป็นเมื่อยังไม่ผ่าน บอกให้ชัดว่าต้องแก้ตรงไหน"
        error={fixError}
      >
        <textarea
          id="media-review-fix"
          name="fix"
          rows={2}
          maxLength={300}
          className={INPUT_CLASS}
          {...describedBy('media-review-fix', fixError)}
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" name="verdict" value="pass" disabled={pending}>
          คุณภาพผ่าน
        </Button>
        <Button type="submit" name="verdict" value="fix" variant="secondary" disabled={pending}>
          ให้แก้ก่อน
        </Button>
      </div>
      <FormNotice state={state} />
    </form>
  );
}
