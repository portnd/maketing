'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { DOCUMENT_KINDS } from '../../server/actions/inputs';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { documentKindLabel } from '../labels';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

export function AddDocumentForm({ action }: { readonly action: FormAction<FormState> }): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const errors = {
    kind: fieldError(state, 'kind'),
    title: fieldError(state, 'title'),
    text: fieldError(state, 'text'),
    sourceUri: fieldError(state, 'sourceUri'),
  };
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="doc-kind" label="ประเภทเอกสาร" error={errors.kind}>
          <select
            id="doc-kind"
            name="kind"
            defaultValue="service_doc"
            className={INPUT_CLASS}
            {...describedBy('doc-kind', errors.kind)}
          >
            {DOCUMENT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {documentKindLabel(kind)}
              </option>
            ))}
          </select>
        </Field>
        <Field id="doc-title" label="ชื่อเอกสาร" error={errors.title}>
          <input
            id="doc-title"
            name="title"
            required
            maxLength={300}
            className={INPUT_CLASS}
            {...describedBy('doc-title', errors.title)}
          />
        </Field>
      </div>
      <Field
        id="doc-source"
        label="ลิงก์ต้นทาง (ถ้ามี)"
        hint="เช่น หน้าเว็บที่คัดลอกเนื้อหามา"
        error={errors.sourceUri}
      >
        <input
          id="doc-source"
          name="sourceUri"
          type="url"
          inputMode="url"
          maxLength={2048}
          className={INPUT_CLASS}
          {...describedBy('doc-source', errors.sourceUri)}
        />
      </Field>
      <Field
        id="doc-text"
        label="เนื้อหา"
        hint="วางข้อความทั้งหมดของเอกสาร ข้อมูลส่วนตัวในรีวิวลูกค้า (เบอร์โทร อีเมล LINE ID) จะถูกตัดออกอัตโนมัติ"
        error={errors.text}
      >
        <textarea
          id="doc-text"
          name="text"
          required
          rows={10}
          className={INPUT_CLASS}
          {...describedBy('doc-text', errors.text)}
        />
      </Field>
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังเพิ่ม…' : 'เพิ่มเอกสาร'}
      </Button>
    </form>
  );
}
