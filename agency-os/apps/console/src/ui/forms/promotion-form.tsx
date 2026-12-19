'use client';

import { useState, type ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import { Button, describedBy, Field, ICON, Icon, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/** Once, when the form opens: the next thing to do is to type. */
const take = (input: HTMLInputElement | null): void => {
  input?.focus();
};

/**
 * A new offer in the shop's words (ADR 0058): its name, what the customer gets, and when. Closed
 * until asked for, and closed again once it is saved.
 */
export function PromotionForm({
  action,
  idPrefix = 'promotion',
}: {
  readonly action: FormAction<FormState>;
  readonly idPrefix?: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  // Remembered with the answer it followed: a later success closes the form by itself.
  const [openedAfter, setOpenedAfter] = useState<FormState>();
  const open = openedAfter !== undefined && (state === openedAfter || state.status === 'error');
  const errors = {
    name: fieldError(state, 'name'),
    offer: fieldError(state, 'offer'),
    startsOn: fieldError(state, 'startsOn'),
    endsOn: fieldError(state, 'endsOn'),
  };
  const ids = {
    name: `${idPrefix}-name`,
    offer: `${idPrefix}-offer`,
    startsOn: `${idPrefix}-starts`,
    endsOn: `${idPrefix}-ends`,
  };

  if (!open) {
    return (
      <div className="space-y-3">
        {state.status === 'success' ? <FormNotice state={state} /> : null}
        <Button
          onClick={() => {
            setOpenedAfter(state);
          }}
        >
          <Icon path={ICON.add} />
          เพิ่มโปรโมชั่น
        </Button>
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      aria-label="เพิ่มโปรโมชั่น"
      className="space-y-4 rounded-2xl border border-line bg-panel p-5"
      noValidate
    >
      <Field id={ids.name} label="ชื่อโปร" error={errors.name}>
        <input
          ref={take}
          id={ids.name}
          name="name"
          maxLength={120}
          placeholder="เช่น ลายเล็บปีใหม่"
          className={INPUT_CLASS}
          {...describedBy(ids.name, errors.name)}
        />
      </Field>
      <Field
        id={ids.offer}
        label="ลูกค้าได้อะไร ราคาเท่าไร"
        hint="เขียนแบบที่บอกลูกค้าหน้าร้าน รวมเงื่อนไขด้วย"
        error={errors.offer}
      >
        <textarea
          id={ids.offer}
          name="offer"
          rows={3}
          maxLength={1_000}
          placeholder="เช่น ลายปีใหม่ 1–2 นิ้ว 1,200 บาท ทั้งมือ 1,500 บาท"
          className={INPUT_CLASS}
          {...describedBy(ids.offer, errors.offer)}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={ids.startsOn} label="เริ่มวันที่" hint="ไม่ใส่ = เริ่มวันนี้" error={errors.startsOn}>
          <input
            id={ids.startsOn}
            name="startsOn"
            type="date"
            className={INPUT_CLASS}
            {...describedBy(ids.startsOn, errors.startsOn)}
          />
        </Field>
        <Field id={ids.endsOn} label="วันสุดท้าย" hint="ไม่ใส่ = ยังไม่กำหนด" error={errors.endsOn}>
          <input
            id={ids.endsOn}
            name="endsOn"
            type="date"
            className={INPUT_CLASS}
            {...describedBy(ids.endsOn, errors.endsOn)}
          />
        </Field>
      </div>
      <FormNotice state={state} />
      <div className="flex flex-wrap gap-2.5 [&>button]:min-h-12 [&>button]:flex-[1_1_140px]">
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() => {
            setOpenedAfter(undefined);
          }}
        >
          ยกเลิก
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? 'กำลังบันทึก…' : 'บันทึกโปร'}
        </Button>
      </div>
    </form>
  );
}
