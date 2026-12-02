'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import {
  ACCOUNT_STATUSES,
  DATA_SOURCES,
  LOST_REASONS,
  OPEN_STAGES,
  SIZE_BANDS,
} from '../../server/actions/pipeline-inputs';
import type { Account, Deal, PipelineSettings } from '../../server/api/pipeline-client';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import {
  accountStatusLabel,
  lostReasonLabel,
  NEXT_STAGES,
  sizeBandLabel,
  sourceLabel,
  stageLabel,
} from '../pipeline-labels';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/** Pipeline forms (ADR 0036). Each posts to a Server Action that validates everything again. */

function TextField({
  id,
  name,
  label,
  state,
  hint,
  maxLength,
  type = 'text',
  defaultValue,
  required = false,
}: {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly state: FormState;
  readonly hint?: string;
  readonly maxLength: number;
  readonly type?: 'text' | 'email' | 'tel' | 'url' | 'date';
  readonly defaultValue?: string;
  readonly required?: boolean;
}): ReactNode {
  const error = fieldError(state, name);
  return (
    <Field id={id} label={label} error={error} {...(hint === undefined ? {} : { hint })}>
      <input
        id={id}
        name={name}
        type={type}
        maxLength={maxLength}
        required={required}
        defaultValue={defaultValue}
        className={INPUT_CLASS}
        {...describedBy(id, error)}
      />
    </Field>
  );
}

function SourceFields({ state, prefix }: { readonly state: FormState; readonly prefix: string }) {
  const sourceError = fieldError(state, 'source');
  return (
    <>
      <Field
        id={`${prefix}-source`}
        label="แหล่งที่มาของข้อมูล"
        hint="บันทึกทุกครั้งตาม PDPA ห้ามใช้ข้อมูลที่ scrape จากแพลตฟอร์มที่ไม่อนุญาต"
        error={sourceError}
      >
        <select
          id={`${prefix}-source`}
          name="source"
          required
          defaultValue=""
          className={INPUT_CLASS}
          {...describedBy(`${prefix}-source`, sourceError)}
        >
          <option value="" disabled>
            เลือกแหล่งที่มา
          </option>
          {DATA_SOURCES.map((source) => (
            <option key={source} value={source}>
              {sourceLabel(source)}
            </option>
          ))}
        </select>
      </Field>
      <TextField
        id={`${prefix}-source-note`}
        name="sourceNote"
        label="รายละเอียดแหล่งที่มา (ถ้ามี)"
        hint="เช่น ลิงก์หน้าเว็บ ชื่องาน หรือชื่อผู้แนะนำ"
        maxLength={500}
        state={state}
      />
    </>
  );
}

export function AccountForm({ action }: { readonly action: FormAction<FormState> }): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const sizeError = fieldError(state, 'sizeBand');
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <TextField
        id="account-name"
        name="name"
        label="ชื่อองค์กร"
        maxLength={200}
        state={state}
        required
      />
      <TextField
        id="account-website"
        name="website"
        label="เว็บไซต์ (ถ้ามี)"
        type="url"
        maxLength={2048}
        state={state}
      />
      <TextField
        id="account-industry"
        name="industry"
        label="อุตสาหกรรม"
        maxLength={100}
        state={state}
      />
      <Field id="account-size" label="ขนาดองค์กร" error={sizeError}>
        <select
          id="account-size"
          name="sizeBand"
          defaultValue=""
          className={INPUT_CLASS}
          {...describedBy('account-size', sizeError)}
        >
          <option value="">ไม่ทราบ</option>
          {SIZE_BANDS.map((band) => (
            <option key={band} value={band}>
              {sizeBandLabel(band)}
            </option>
          ))}
        </select>
      </Field>
      <TextField id="account-region" name="region" label="พื้นที่" maxLength={100} state={state} />
      <SourceFields state={state} prefix="account" />
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'เพิ่มองค์กร'}
      </Button>
    </form>
  );
}

export function AccountReviewForm({
  action,
  account,
}: {
  readonly action: FormAction<FormState>;
  readonly account: Account;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action, undefined, null);
  const statusError = fieldError(state, 'status');
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <Field id="account-status" label="สถานะ" error={statusError}>
        <select
          id="account-status"
          name="status"
          defaultValue={account.status}
          className={INPUT_CLASS}
          {...describedBy('account-status', statusError)}
        >
          {ACCOUNT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {accountStatusLabel(status)}
            </option>
          ))}
        </select>
      </Field>
      <TextField
        id="account-fit-score"
        name="fitScore"
        label="คะแนนความเหมาะสม (0–100)"
        maxLength={3}
        state={state}
        defaultValue={account.fitScore === undefined ? '' : String(account.fitScore)}
      />
      <TextField
        id="account-fit-reason"
        name="fitReason"
        label="เหตุผล"
        maxLength={1000}
        state={state}
        defaultValue={account.fitReason ?? ''}
      />
      <FormNotice state={state} />
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'บันทึก'}
      </Button>
    </form>
  );
}

export function ContactForm({ action }: { readonly action: FormAction<FormState> }): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <TextField
        id="contact-name"
        name="fullName"
        label="ชื่อ"
        maxLength={200}
        state={state}
        required
      />
      <TextField id="contact-role" name="role" label="ตำแหน่ง" maxLength={200} state={state} />
      <TextField
        id="contact-email"
        name="email"
        label="อีเมลที่ทำงาน (ถ้ามี)"
        type="email"
        maxLength={254}
        state={state}
      />
      <TextField
        id="contact-phone"
        name="phone"
        label="เบอร์โทรที่ทำงาน (ถ้ามี)"
        type="tel"
        maxLength={32}
        state={state}
      />
      <SourceFields state={state} prefix="contact" />
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'เพิ่มผู้ติดต่อ'}
      </Button>
    </form>
  );
}

export function DealForm({ action }: { readonly action: FormAction<FormState> }): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const offerError = fieldError(state, 'offerText');
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <TextField id="deal-title" name="title" label="ชื่อดีล" maxLength={200} state={state} required />
      <TextField
        id="deal-value"
        name="value"
        label="มูลค่า (บาท)"
        hint="เช่น 45000 หรือ 45,000.50"
        maxLength={20}
        state={state}
        required
      />
      <Field id="deal-offer" label="ข้อเสนอ (ถ้ามี)" error={offerError}>
        <textarea
          id="deal-offer"
          name="offerText"
          rows={2}
          maxLength={2000}
          className={INPUT_CLASS}
          {...describedBy('deal-offer', offerError)}
        />
      </Field>
      <TextField
        id="deal-close"
        name="expectedCloseDate"
        label="คาดว่าจะปิดการขาย (ถ้ามี)"
        type="date"
        maxLength={10}
        state={state}
      />
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'เปิดดีล'}
      </Button>
    </form>
  );
}

export function StageForm({
  action,
  stage,
}: {
  readonly action: FormAction<FormState>;
  readonly stage: Deal['stage'];
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const next = NEXT_STAGES[stage];
  const stageError = fieldError(state, 'stage');
  const reasonError = fieldError(state, 'lostReason');
  if (next.length === 0) {
    return <p className="text-sm text-slate-600">ดีลนี้ปิดแล้ว เปลี่ยนขั้นไม่ได้</p>;
  }
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <Field id="deal-stage" label="ย้ายไปขั้น" error={stageError}>
        <select
          id="deal-stage"
          name="stage"
          defaultValue={next[0]}
          className={INPUT_CLASS}
          {...describedBy('deal-stage', stageError)}
        >
          {next.map((option) => (
            <option key={option} value={option}>
              {stageLabel(option)}
            </option>
          ))}
        </select>
      </Field>
      <Field id="deal-lost-reason" label="เหตุผลถ้าไม่สำเร็จ" error={reasonError}>
        <select
          id="deal-lost-reason"
          name="lostReason"
          defaultValue=""
          className={INPUT_CLASS}
          {...describedBy('deal-lost-reason', reasonError)}
        >
          <option value="">-</option>
          {LOST_REASONS.map((reason) => (
            <option key={reason} value={reason}>
              {lostReasonLabel(reason)}
            </option>
          ))}
        </select>
      </Field>
      <TextField
        id="deal-lost-note"
        name="lostNote"
        label="หมายเหตุ"
        maxLength={1000}
        state={state}
      />
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'ย้ายขั้น'}
      </Button>
    </form>
  );
}

export function IcpForm({
  action,
  settings,
}: {
  readonly action: FormAction<FormState>;
  readonly settings: PipelineSettings;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action, undefined, null);
  const list = (name: 'industries' | 'regions' | 'roles', label: string) => {
    const error = fieldError(state, name);
    return (
      <Field id={`icp-${name}`} label={label} hint="หนึ่งรายการต่อบรรทัด" error={error}>
        <textarea
          id={`icp-${name}`}
          name={name}
          rows={3}
          defaultValue={settings.icp[name].join('\n')}
          className={INPUT_CLASS}
          {...describedBy(`icp-${name}`, error)}
        />
      </Field>
    );
  };
  const probabilityError = fieldError(state, 'stageProbabilities');
  const notesError = fieldError(state, 'notes');
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-4" noValidate>
      {list('industries', 'อุตสาหกรรมเป้าหมาย')}
      <fieldset>
        <legend className="mb-1 text-sm font-medium text-slate-800">ขนาดองค์กร</legend>
        <div className="flex flex-wrap gap-3">
          {SIZE_BANDS.map((band) => (
            <label key={band} className="flex items-center gap-1 text-sm">
              <input
                type="checkbox"
                name="sizeBands"
                value={band}
                defaultChecked={settings.icp.sizeBands.includes(band)}
              />
              {sizeBandLabel(band)}
            </label>
          ))}
        </div>
      </fieldset>
      {list('regions', 'พื้นที่')}
      {list('roles', 'ตำแหน่งที่ต้องการติดต่อ')}
      <Field id="icp-notes" label="หมายเหตุ" error={notesError}>
        <textarea
          id="icp-notes"
          name="notes"
          rows={3}
          maxLength={2000}
          defaultValue={settings.icp.notes ?? ''}
          className={INPUT_CLASS}
          {...describedBy('icp-notes', notesError)}
        />
      </Field>
      <fieldset>
        <legend className="mb-1 text-sm font-medium text-slate-800">
          โอกาสปิดการขายต่อขั้น (%) ใช้คำนวณพยากรณ์รายได้
        </legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {OPEN_STAGES.map((stage) => (
            <label key={stage} className="text-sm">
              {stageLabel(stage)}
              <input
                type="number"
                name={`probability_${stage}`}
                min={0}
                max={100}
                step={1}
                defaultValue={settings.stageProbabilities[stage]}
                className={INPUT_CLASS}
              />
            </label>
          ))}
        </div>
        {probabilityError === undefined ? null : (
          <p className="mt-1 text-xs text-red-700">{probabilityError}</p>
        )}
      </fieldset>
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'บันทึก ICP'}
      </Button>
    </form>
  );
}

export function OutcomeForm({ action }: { readonly action: FormAction<FormState> }): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-2">
      <p className="text-sm text-slate-600">บันทึกคำตอบของลูกค้าต่อข้อเสนอนี้</p>
      <div className="flex gap-2">
        <Button type="submit" name="outcome" value="accepted" disabled={pending}>
          ลูกค้าตอบรับ
        </Button>
        <Button
          type="submit"
          name="outcome"
          value="declined"
          variant="secondary"
          disabled={pending}
        >
          ลูกค้าปฏิเสธ
        </Button>
      </div>
      <FormNotice state={state} />
    </form>
  );
}
