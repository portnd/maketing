'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/**
 * The client's decision on one item: approve (comment optional) or ask for changes (comment
 * required, checked again on the server). One decision per submit; the API accepts one.
 */
export function PortalReviewForm({
  action,
  idPrefix,
  changesHint,
  approveLabel = 'อนุมัติ',
}: {
  readonly action: FormAction<FormState>;
  readonly idPrefix: string;
  /** What happens after "ขอให้แก้ไข", in the client's words. */
  readonly changesHint: string;
  readonly approveLabel?: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const commentId = `${idPrefix}-comment`;
  const error = fieldError(state, 'comment');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-3"
      aria-label="ตัดสินรายการนี้"
      noValidate
    >
      <Field id={commentId} label="ความเห็นถึงทีมงาน" hint={changesHint} error={error}>
        <textarea
          id={commentId}
          name="comment"
          rows={3}
          maxLength={2_000}
          className={INPUT_CLASS}
          {...describedBy(commentId, error)}
        />
      </Field>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" name="decision" value="approve" disabled={pending}>
          {approveLabel}
        </Button>
        <Button
          type="submit"
          name="decision"
          value="request_changes"
          variant="secondary"
          disabled={pending}
        >
          ขอให้แก้ไข
        </Button>
      </div>
      <FormNotice state={state} />
    </form>
  );
}
