'use client';

import type { ReactNode } from 'react';
import { ORDER_FILES, type OrderFile } from '../../server/actions/content-inputs';
import type { FormState } from '../../server/actions/form-state';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/** Orders a new piece: what it is about and which files to make (ADR 0055). */
export function OrderForm({ action }: { readonly action: FormAction<FormState> }): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const titleError = fieldError(state, 'title');
  const filesError = fieldError(state, 'files');
  const detailError = fieldError(state, 'detail');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="max-w-xl space-y-5"
      aria-label="สั่งผลิตชิ้นใหม่"
      noValidate
    >
      <Field id="order-title" label="อยากทำเรื่องอะไร" error={titleError}>
        <input
          id="order-title"
          name="title"
          maxLength={200}
          placeholder="เช่น เซ็ตใหม่รับตรุษจีน"
          className={INPUT_CLASS}
          {...describedBy('order-title', titleError)}
        />
      </Field>
      <fieldset className="space-y-1" {...describedBy('order-files', filesError)}>
        <legend className="text-sm font-medium text-slate-800">ไฟล์ที่ต้องการ</legend>
        {(Object.keys(ORDER_FILES) as OrderFile[]).map((file) => (
          <label key={file} className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="checkbox"
              name="files"
              value={file}
              defaultChecked
              className="size-5 accent-accent"
            />
            {ORDER_FILES[file]}
          </label>
        ))}
        {filesError === undefined ? null : (
          <p id="order-files-error" className="text-xs text-red-700">
            {filesError}
          </p>
        )}
      </fieldset>
      <Field id="order-audience" label="ทำให้ใครดู" error={fieldError(state, 'audience')}>
        <select id="order-audience" name="audience" defaultValue="b2c" className={INPUT_CLASS}>
          <option value="b2c">ลูกค้าทั่วไป</option>
          <option value="b2b">องค์กร</option>
        </select>
      </Field>
      <Field
        id="order-detail"
        label="รายละเอียดเพิ่มเติม (ไม่บังคับ)"
        hint="เช่น ราคา โปรโมชัน วันที่อยากใช้ หรือรูปที่อยากให้อยู่ในงาน"
        error={detailError}
      >
        <textarea
          id="order-detail"
          name="detail"
          rows={4}
          maxLength={1_500}
          className={INPUT_CLASS}
          {...describedBy('order-detail', detailError)}
        />
      </Field>
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังส่ง…' : 'ส่งเข้าคิวผลิต'}
      </Button>
    </form>
  );
}
