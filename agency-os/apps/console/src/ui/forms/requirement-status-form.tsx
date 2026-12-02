'use client';

import type { ReactNode } from 'react';
import { IDLE, type FormState } from '../../server/actions/form-state';
import { REQUIREMENT_OWNERS, REQUIREMENT_STATUSES } from '../../server/actions/inputs';
import type { ReadinessRequirement } from '../../server/api/client';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { ownerLabel, requirementStatusLabel } from '../labels';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/**
 * Records the status of one manual data requirement. It starts from what is recorded and keeps
 * what was typed after saving, because the page shows the same values once it refreshes.
 */
export function RequirementStatusForm({
  action,
  requirement,
}: {
  readonly action: FormAction<FormState>;
  readonly requirement: Pick<
    ReadinessRequirement,
    'key' | 'label' | 'status' | 'owner' | 'note' | 'evidenceUrl'
  >;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action, IDLE, null);
  const prefix = `requirement-${requirement.key.replace('.', '-')}`;
  const ids = {
    status: `${prefix}-status`,
    owner: `${prefix}-owner`,
    note: `${prefix}-note`,
    evidenceUrl: `${prefix}-evidence`,
  };
  const errors = {
    status: fieldError(state, 'status'),
    owner: fieldError(state, 'owner'),
    note: fieldError(state, 'note'),
    evidenceUrl: fieldError(state, 'evidenceUrl'),
  };
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="mt-3 space-y-3"
      aria-label={`อัปเดตสถานะ: ${requirement.label}`}
      noValidate
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={ids.status} label="สถานะ" error={errors.status}>
          <select
            id={ids.status}
            name="status"
            defaultValue={requirement.status}
            className={INPUT_CLASS}
            {...describedBy(ids.status, errors.status)}
          >
            {REQUIREMENT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {requirementStatusLabel(status)}
              </option>
            ))}
          </select>
        </Field>
        <Field id={ids.owner} label="ผู้รับผิดชอบ" error={errors.owner}>
          <select
            id={ids.owner}
            name="owner"
            defaultValue={requirement.owner}
            className={INPUT_CLASS}
            {...describedBy(ids.owner, errors.owner)}
          >
            {REQUIREMENT_OWNERS.map((owner) => (
              <option key={owner} value={owner}>
                {ownerLabel(owner)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field id={ids.note} label="หมายเหตุ (ถ้ามี)" error={errors.note}>
        <textarea
          id={ids.note}
          name="note"
          rows={2}
          maxLength={1000}
          defaultValue={requirement.note ?? ''}
          className={INPUT_CLASS}
          {...describedBy(ids.note, errors.note)}
        />
      </Field>
      <Field
        id={ids.evidenceUrl}
        label="ลิงก์หลักฐาน (ถ้ามี)"
        hint="https:// เช่น ภาพหน้าจอใน Drive หรือหน้าตั้งค่าที่เห็นสิทธิ์แล้ว"
        error={errors.evidenceUrl}
      >
        <input
          id={ids.evidenceUrl}
          name="evidenceUrl"
          type="url"
          maxLength={2048}
          defaultValue={requirement.evidenceUrl ?? ''}
          className={INPUT_CLASS}
          {...describedBy(ids.evidenceUrl, errors.evidenceUrl)}
        />
      </Field>
      <FormNotice state={state} />
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'บันทึกสถานะ'}
      </Button>
    </form>
  );
}
