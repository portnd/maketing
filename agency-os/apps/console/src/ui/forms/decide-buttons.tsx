'use client';

import { useState, type ReactNode } from 'react';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';
import { PinnedNotes } from './pinned-notes';
import { fieldError } from './use-action-form';

type Notice = Parameters<typeof FormNotice>[0]['state'];

/** Once, when the box opens: the next thing to do is to type. */
const take = (box: HTMLTextAreaElement | null) => {
  box?.focus();
};

/**
 * Yes or "please fix" (ADR 0057): two buttons, at the thumb on a phone. Asking for a fix opens the
 * words it needs; only then is it sent. Used inside a decision form, which posts `decision`.
 */
export function DecideButtons({
  yes,
  ask,
  state,
  pending,
  commentId,
  example,
  hint,
  pin = false,
  caption,
  children,
}: {
  /** Absent when the reader may only send back. */
  readonly yes: { readonly value: string; readonly label: string } | undefined;
  /** What the other button says; absent when the piece cannot be sent back. */
  readonly ask: string | undefined;
  readonly state: Notice;
  readonly pending: boolean;
  readonly commentId: string;
  readonly example?: string | undefined;
  readonly hint?: string;
  /** Pin each note to the picture or clip moment on screen (a piece's page, ADR 0057). */
  readonly pin?: boolean;
  /** The caption, which the reader may rewrite in their own words while asking for a fix. */
  readonly caption?: string | undefined;
  /** What must be confirmed before saying yes. */
  readonly children?: ReactNode;
}): ReactNode {
  // Remembered with the answer it followed: a later success closes the box by itself.
  const [askedAfter, setAskedAfter] = useState<Notice>();
  const asking = askedAfter !== undefined && (state === askedAfter || state.status === 'error');
  const error = fieldError(state, 'comment');
  if (yes === undefined && ask === undefined) return <FormNotice state={state} />;
  const row = 'flex flex-wrap gap-2.5 [&>button]:min-h-14 [&>button]:flex-[1_1_140px]';
  if (asking) {
    return (
      <div className="space-y-3">
        {pin ? (
          <PinnedNotes
            id={commentId}
            example={example}
            hint={hint}
            error={error}
            caption={caption}
          />
        ) : (
          <Field
            id={commentId}
            label="อยากให้แก้ตรงไหน"
            error={error}
            {...(hint !== undefined && { hint })}
          >
            <textarea
              ref={take}
              id={commentId}
              name="comment"
              rows={3}
              maxLength={2_000}
              placeholder={example}
              className={INPUT_CLASS}
              {...describedBy(commentId, error)}
            />
          </Field>
        )}
        <FormNotice state={state} />
        <div className={row}>
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => {
              setAskedAfter(undefined);
            }}
          >
            ยกเลิก
          </Button>
          <Button type="submit" name="decision" value="request_changes" disabled={pending}>
            ส่งให้ทีมแก้
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div
      // Only a real decision takes the dock's place; pulling a piece back can wait its turn.
      {...(yes !== undefined && { 'data-decide': '' })}
      className={`space-y-3 ${
        yes === undefined
          ? ''
          : 'max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:z-20 max-sm:bg-film max-sm:p-3'
      }`}
    >
      {children}
      <FormNotice state={state} />
      <div className={row}>
        {ask === undefined ? null : (
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => {
              setAskedAfter(state);
            }}
          >
            {ask}
          </Button>
        )}
        {yes === undefined ? null : (
          <Button type="submit" name="decision" value={yes.value} disabled={pending}>
            {yes.label}
          </Button>
        )}
      </div>
    </div>
  );
}
