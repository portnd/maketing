'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/**
 * Confirm or reject a persona (ADR 0035), with an optional note. The API decides who may: the
 * people who approve the Brand Profile (brand.profile.approve).
 */
export function PersonaDecisionForm({
  action,
  personaId,
  reconfirming,
}: {
  readonly action: FormAction<FormState>;
  readonly personaId: string;
  /** True when a stale persona is up for re-confirmation (rejecting retires it). */
  readonly reconfirming: boolean;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const id = `persona-note-${personaId}`;
  const error = fieldError(state, 'note');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-2 pt-2"
      aria-label="ยืนยันกลุ่มลูกค้า"
      noValidate
    >
      <Field id={id} label="หมายเหตุ (ไม่บังคับ)" error={error}>
        <textarea
          id={id}
          name="note"
          rows={2}
          maxLength={2_000}
          className={INPUT_CLASS}
          {...describedBy(id, error)}
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" name="decision" value="approve" disabled={pending}>
          {reconfirming ? 'ยืนยันอีกครั้ง' : 'ยืนยันกลุ่มนี้'}
        </Button>
        <Button type="submit" name="decision" value="reject" variant="secondary" disabled={pending}>
          {reconfirming ? 'ไม่ยืนยัน (เลิกใช้)' : 'ไม่ยืนยัน'}
        </Button>
      </div>
      <FormNotice state={state} />
    </form>
  );
}

/**
 * Approve or reject a Keyword Planner export (ADR 0045), with an optional note. Approving records
 * it as evidence in the approver's name; the API decides who may (brand.profile.approve).
 */
export function PlannerExportDecisionForm({
  action,
  exportId,
}: {
  readonly action: FormAction<FormState>;
  readonly exportId: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const id = `planner-export-note-${exportId}`;
  const error = fieldError(state, 'note');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-2 pt-2"
      aria-label="อนุมัติปริมาณการค้นหาจาก Keyword Planner"
      noValidate
    >
      <Field id={id} label="หมายเหตุ (ไม่บังคับ)" error={error}>
        <textarea
          id={id}
          name="note"
          rows={2}
          maxLength={2_000}
          className={INPUT_CLASS}
          {...describedBy(id, error)}
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" name="decision" value="approve" disabled={pending}>
          อนุมัติไฟล์นี้
        </Button>
        <Button type="submit" name="decision" value="reject" variant="secondary" disabled={pending}>
          ไม่อนุมัติ
        </Button>
      </div>
      <FormNotice state={state} />
    </form>
  );
}
