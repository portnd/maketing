'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/**
 * The team's decision on a piece (ADR 0055): let the client see it, send it back, or approve it on
 * the client's behalf. Only the moves the item allows and the member may make are offered.
 */
export function TeamDecisionForm({
  action,
  canPass,
  canApprove,
  canSendBack,
  needsListening,
  sendBackLabel,
}: {
  readonly action: FormAction<FormState>;
  readonly canPass: boolean;
  readonly canApprove: boolean;
  readonly canSendBack: boolean;
  /** Nobody has heard the clip yet, and the reviewer of the pictures cannot hear. */
  readonly needsListening: boolean;
  readonly sendBackLabel: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const error = fieldError(state, 'comment');
  const wide = 'w-full';
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-4" aria-label="ตัดสินใจ" noValidate>
      {needsListening ? (
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" name="soundHeard" value="yes" className="size-5 accent-accent" />
          เปิดคลิปฟังเสียงจนจบแล้ว เสียงดี
        </label>
      ) : null}
      {canPass ? (
        <Button
          type="submit"
          name="decision"
          value="pass_to_client"
          disabled={pending}
          className={wide}
        >
          ผ่าน ส่งให้ลูกค้าอนุมัติ
        </Button>
      ) : null}
      <FormNotice state={state} />
      {canSendBack ? (
        <div className="space-y-2">
          <Field id="team-comment" label="ถ้าอยากให้แก้ บอกจุดที่ต้องแก้" error={error}>
            <textarea
              id="team-comment"
              name="comment"
              rows={3}
              maxLength={2_000}
              placeholder="เช่น ขยายตัวหนังสือในภาพที่ 2"
              className={INPUT_CLASS}
              {...describedBy('team-comment', error)}
            />
          </Field>
          <Button
            type="submit"
            name="decision"
            value="request_changes"
            variant="secondary"
            disabled={pending}
            className={wide}
          >
            {sendBackLabel}
          </Button>
        </div>
      ) : null}
      {canApprove ? (
        <details className="text-sm text-slate-600">
          <summary className="cursor-pointer py-2 font-medium">ลูกค้าให้เราตัดสินแทน</summary>
          <p className="mb-2">ใช้เมื่อลูกค้ามอบให้ทีมเราอนุมัติเอง ระบบจะบันทึกว่าทีมเราเป็นผู้อนุมัติ</p>
          <Button
            type="submit"
            name="decision"
            value="approve"
            variant="secondary"
            disabled={pending}
            className={wide}
          >
            อนุมัติแทนลูกค้า
          </Button>
        </details>
      ) : null}
    </form>
  );
}
