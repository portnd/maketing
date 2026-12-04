'use client';

import type { ReactNode } from 'react';
import { IDLE, type FormState } from '../../server/actions/form-state';
import { LANDING_PAGE_KEYS } from '../../server/actions/growth-inputs';
import type { GrowthSettings } from '../../server/api/growth-client';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/**
 * Growth Content Loop forms (ADR 0040): deciding what is pending on a playbook lesson (adopting
 * it, or retiring it) and the brand's landing pages and freshness settings. The API checks every
 * value again.
 */

/** Approve or reject what is pending on a lesson, with an optional note. */
export function LessonDecisionForm({
  action,
  lessonId,
  retiring,
}: {
  readonly action: FormAction<FormState>;
  readonly lessonId: string;
  /** True when the pending request is to retire the lesson rather than adopt it. */
  readonly retiring: boolean;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const id = `lesson-note-${lessonId}`;
  const error = fieldError(state, 'note');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-2 pt-2"
      aria-label={retiring ? 'ตัดสินใจเลิกใช้บทเรียน' : 'อนุมัติบทเรียน'}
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
          {retiring ? 'เลิกใช้' : 'อนุมัติให้ใช้'}
        </Button>
        <Button type="submit" name="decision" value="reject" variant="secondary" disabled={pending}>
          {retiring ? 'ใช้ต่อ (ยืนยันใหม่)' : 'ไม่อนุมัติ'}
        </Button>
      </div>
      <FormNotice state={state} />
    </form>
  );
}

const LANDING_LABEL: Readonly<Record<(typeof LANDING_PAGE_KEYS)[number], string>> = {
  default: 'หน้า landing หลัก',
  line_add: 'หน้าเพิ่มเพื่อน LINE',
  booking_request: 'หน้าขอจอง',
  quote_request: 'หน้าขอใบเสนอราคา / นัดสำรวจ',
  b2b_quote: 'หน้าขอใบเสนอราคา (B2B)',
  phone_call: 'หน้าโทรติดต่อ',
  form_lead: 'หน้าฟอร์มให้ติดต่อกลับ',
  purchase: 'หน้าสั่งซื้อ',
};

export function GrowthSettingsForm({
  action,
  settings,
}: {
  readonly action: FormAction<FormState>;
  readonly settings: GrowthSettings;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action, IDLE, null);
  const error = (name: string) => fieldError(state, name);
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-4"
      aria-label="ตั้งค่าการเติบโต"
      noValidate
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {LANDING_PAGE_KEYS.map((key) => {
          const id = `growth-${key}`;
          const message = error(`landingPages.${key}`);
          return (
            <Field
              key={key}
              id={id}
              label={LANDING_LABEL[key]}
              hint={
                key === 'default' ? 'ใช้เมื่อเป้าหมายของชิ้นงานไม่มีหน้าเฉพาะ' : 'https:// เว้นว่างเพื่อใช้หน้าหลัก'
              }
              error={message}
            >
              <input
                id={id}
                name={key}
                type="url"
                defaultValue={settings.landingPages[key] ?? ''}
                className={INPUT_CLASS}
                {...describedBy(id, message)}
              />
            </Field>
          );
        })}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          id="growth-halfLifeWeeks"
          label="ครึ่งชีวิตของผลลัพธ์ (สัปดาห์)"
          hint="ผลที่เก่ากว่านี้มีน้ำหนักครึ่งหนึ่งในการจัดอันดับ ค่าเริ่มต้น 6"
          error={error('halfLifeWeeks')}
        >
          <input
            id="growth-halfLifeWeeks"
            name="halfLifeWeeks"
            type="number"
            min={1}
            max={52}
            defaultValue={settings.halfLifeWeeks}
            className={INPUT_CLASS}
            {...describedBy('growth-halfLifeWeeks', error('halfLifeWeeks'))}
          />
        </Field>
        <Field
          id="growth-staleAfterWeeks"
          label="บทเรียนล้าสมัยเมื่อไม่มีหลักฐานใหม่ (สัปดาห์)"
          hint="ค่าเริ่มต้น 8"
          error={error('staleAfterWeeks')}
        >
          <input
            id="growth-staleAfterWeeks"
            name="staleAfterWeeks"
            type="number"
            min={2}
            max={52}
            defaultValue={settings.staleAfterWeeks}
            className={INPUT_CLASS}
            {...describedBy('growth-staleAfterWeeks', error('staleAfterWeeks'))}
          />
        </Field>
      </div>
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'บันทึกการตั้งค่า'}
      </Button>
    </form>
  );
}
