'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { DecideButtons } from './decide-buttons';
import { useActionForm, type FormAction } from './use-action-form';

/**
 * The client's decision on one item: approve, or say what to fix and ask for changes (the comment
 * is checked again on the server). One decision per submit; the API accepts one.
 */
export function PortalReviewForm({
  action,
  idPrefix,
  changesHint,
  approveLabel = 'อนุมัติ',
  example,
  pin = false,
  caption,
  next,
}: {
  readonly action: FormAction<FormState>;
  readonly idPrefix: string;
  /** What happens after "ขอให้แก้ไข", in the client's words. */
  readonly changesHint: string;
  readonly approveLabel?: string;
  /** What a useful comment looks like, shown in the empty box. */
  readonly example?: string;
  /** Pin each note to the picture or clip moment on screen (a piece's page). */
  readonly pin?: boolean;
  /** Offered for rewriting when a fix is asked (a piece's page). */
  readonly caption?: string;
  /** The piece to go on to once this one is sent back. */
  readonly next?: string | undefined;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  return (
    <form ref={formRef} onSubmit={onSubmit} aria-label="ตัดสินรายการนี้" noValidate>
      <DecideButtons
        yes={{ value: 'approve', label: approveLabel }}
        ask="ขอให้แก้ไข"
        state={state}
        pending={pending}
        commentId={`${idPrefix}-comment`}
        example={example}
        hint={changesHint}
        pin={pin}
        caption={caption}
      />
      {next === undefined ? null : <input type="hidden" name="next" value={next} />}
    </form>
  );
}
