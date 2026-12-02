'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/**
 * Names a gap topic from a weekly group (ADR 0038): the group's questions travel as hidden
 * fields, so the topic starts with them.
 */
export function NameTopicForm({
  action,
  groupKey,
  questionIds,
  suggestedName,
}: {
  readonly action: FormAction<FormState>;
  readonly groupKey: string;
  readonly questionIds: readonly string[];
  readonly suggestedName: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const inputId = `topic-name-${groupKey}`;
  const error = fieldError(state, 'name') ?? fieldError(state, 'questionIds');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-2"
      aria-label="ตั้งเป็นเรื่องที่เอกสารยังขาด"
      noValidate
    >
      {questionIds.map((questionId) => (
        <input key={questionId} type="hidden" name="questionId" value={questionId} />
      ))}
      <Field
        id={inputId}
        label="ชื่อเรื่องที่เอกสารยังขาด"
        hint="เช่น ที่จอดรถ, การดูแลหลัง session"
        error={error}
      >
        <input
          id={inputId}
          name="name"
          defaultValue={suggestedName}
          maxLength={120}
          className={INPUT_CLASS}
          {...describedBy(inputId, error)}
        />
      </Field>
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'ตั้งเป็นเรื่อง'}
      </Button>
      <FormNotice state={state} />
    </form>
  );
}

/** Approve a gap document (it enters Brand Brain) or send it back with what to change. */
export function GapDocumentReviewForm({
  action,
}: {
  readonly action: FormAction<FormState>;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const error = fieldError(state, 'comment');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-2"
      aria-label="ตรวจเอกสารที่ร่าง"
      noValidate
    >
      <Field
        id="gap-review-comment"
        label="ความเห็นถึงผู้ร่าง"
        hint="จำเป็นเมื่อขอให้แก้ไข บอกให้ชัดว่าข้อมูลไหนผิดหรือขาด"
        error={error}
      >
        <textarea
          id="gap-review-comment"
          name="comment"
          rows={3}
          maxLength={2_000}
          className={INPUT_CLASS}
          {...describedBy('gap-review-comment', error)}
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" name="decision" value="approve" disabled={pending}>
          อนุมัติและเพิ่มเข้า Brand Brain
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
