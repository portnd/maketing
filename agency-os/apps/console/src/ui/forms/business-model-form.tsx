'use client';

import type { ReactNode } from 'react';
import { IDLE, type FormState } from '../../server/actions/form-state';
import { BUSINESS_MODELS, CLAIM_PACKS } from '../../server/actions/inputs';
import type { Brand } from '../../server/api/client';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { businessModelLabel, claimPackLabel } from '../labels';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/**
 * Sets how the brand sells and which claim packs apply (ADR 0049). It starts from what the brand
 * has and keeps the choice after saving, because the page shows the same values once it
 * refreshes.
 */
export function BusinessModelForm({
  action,
  brand,
}: {
  readonly action: FormAction<FormState>;
  readonly brand: Pick<Brand, 'businessModel' | 'claimPacks'>;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action, IDLE, null);
  const modelError = fieldError(state, 'businessModel');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-4"
      aria-label="ตั้งค่ารูปแบบธุรกิจ"
      noValidate
    >
      <Field id="business-model" label="รูปแบบธุรกิจ" error={modelError}>
        <select
          id="business-model"
          name="businessModel"
          defaultValue={brand.businessModel ?? ''}
          className={INPUT_CLASS}
          {...describedBy('business-model', modelError)}
        >
          <option value="" disabled>
            เลือกรูปแบบธุรกิจ
          </option>
          {BUSINESS_MODELS.map((model) => (
            <option key={model} value={model}>
              {businessModelLabel(model)}
            </option>
          ))}
        </select>
      </Field>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-700">หมวดคำกล่าวอ้างที่ต้องระวัง</legend>
        {CLAIM_PACKS.map((pack) => (
          <label key={pack} className="flex items-start gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              name="claimPacks"
              value={pack}
              defaultChecked={brand.claimPacks.includes(pack)}
              className="mt-0.5"
            />
            <span>{claimPackLabel(pack)}</span>
          </label>
        ))}
        <p className="text-xs text-slate-500">
          ไม่เลือกหมวดใดเลยหมายถึงไม่มีกฎเฉพาะ การเอาหมวดสุขภาพออกจะปิดการตรวจการแบ่งกลุ่มตามภาวะสุขภาพ
        </p>
      </fieldset>
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'บันทึกรูปแบบธุรกิจ'}
      </Button>
    </form>
  );
}
