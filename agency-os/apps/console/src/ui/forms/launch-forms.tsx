'use client';

import { B2B_CONVERSIONS, B2C_CONVERSIONS, conversionLabel } from '../conversions';
import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import type { BriefFields } from '../launch-view';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { REOPEN_REASONS, reopenReasonLabel } from '../launch-labels';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/**
 * The launch and research tabs' forms (ADR 0044, ADR 0047). The API decides who may submit each
 * (web.launch.manage for the launch; research.write and research.manage for research); the page
 * only hides what the role lacks.
 */

/**
 * The Launch Brief or the research scope (D14): goals, the audiences with their primary
 * conversion, site, constraints. The same fields; `kind` names the form.
 */
export function IntakeForm({
  action,
  brief,
  kind = 'brief',
}: {
  readonly action: FormAction<FormState>;
  readonly brief: BriefFields | null;
  readonly kind?: 'brief' | 'scope';
}): ReactNode {
  // A saved brief stays in the form, so keep what is typed after a save too.
  const { state, pending, formRef, onSubmit } = useActionForm(action, undefined, null);
  const b2c = brief?.audiences.find((row) => row.audience === 'b2c');
  const b2b = brief?.audiences.find((row) => row.audience === 'b2b');
  const errors = {
    goals: fieldError(state, 'goals'),
    audiences: fieldError(state, 'audiences'),
    b2cDescription: fieldError(state, 'b2cDescription'),
    b2bDescription: fieldError(state, 'b2bDescription'),
    currentSiteUrl: fieldError(state, 'currentSiteUrl'),
    constraints: fieldError(state, 'constraints'),
  };
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-4"
      aria-label={kind === 'scope' ? 'ขอบเขตงานวิจัยแบรนด์' : 'โจทย์การเปิดตัวเว็บ'}
      noValidate
    >
      <Field id="launch-goals" label="เป้าหมายธุรกิจ (1–3 ข้อ บรรทัดละข้อ)" error={errors.goals}>
        <textarea
          id="launch-goals"
          name="goals"
          rows={3}
          defaultValue={brief?.goals.join('\n') ?? ''}
          className={INPUT_CLASS}
          {...describedBy('launch-goals', errors.goals)}
        />
      </Field>
      <fieldset className="space-y-2 rounded-md border border-slate-200 p-3">
        <legend className="px-1 text-sm font-medium text-slate-800">กลุ่มเป้าหมาย</legend>
        {errors.audiences === undefined ? null : (
          <p className="text-xs text-red-700">{errors.audiences}</p>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="b2c" defaultChecked={brief === null || b2c !== undefined} />
          บุคคล (B2C)
        </label>
        <Field id="launch-b2c-conversion" label="Conversion หลักของ B2C" error={undefined}>
          <select
            id="launch-b2c-conversion"
            name="b2cConversion"
            defaultValue={b2c?.primaryConversion ?? 'booking_request'}
            className={INPUT_CLASS}
          >
            {B2C_CONVERSIONS.map((value) => (
              <option key={value} value={value}>
                {conversionLabel(value)}
              </option>
            ))}
          </select>
        </Field>
        <Field id="launch-b2c-description" label="ใครคือกลุ่ม B2C" error={errors.b2cDescription}>
          <input
            id="launch-b2c-description"
            name="b2cDescription"
            defaultValue={b2c?.description ?? ''}
            maxLength={300}
            className={INPUT_CLASS}
            {...describedBy('launch-b2c-description', errors.b2cDescription)}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="b2b" defaultChecked={b2b !== undefined} />
          องค์กร (B2B)
        </label>
        <Field id="launch-b2b-conversion" label="Conversion หลักของ B2B" error={undefined}>
          <select
            id="launch-b2b-conversion"
            name="b2bConversion"
            defaultValue={b2b?.primaryConversion ?? 'b2b_quote'}
            className={INPUT_CLASS}
          >
            {B2B_CONVERSIONS.map((value) => (
              <option key={value} value={value}>
                {conversionLabel(value)}
              </option>
            ))}
          </select>
        </Field>
        <p className="text-xs text-slate-600">
          ระบบตรวจว่า conversion ตรงกับรูปแบบธุรกิจของแบรนด์ (ADR 0049)
        </p>
        <Field id="launch-b2b-description" label="ใครคือกลุ่ม B2B" error={errors.b2bDescription}>
          <input
            id="launch-b2b-description"
            name="b2bDescription"
            defaultValue={b2b?.description ?? ''}
            maxLength={300}
            className={INPUT_CLASS}
            {...describedBy('launch-b2b-description', errors.b2bDescription)}
          />
        </Field>
      </fieldset>
      <Field id="launch-site" label="เว็บเดิม (https:// เว้นว่างถ้ายังไม่มี)" error={errors.currentSiteUrl}>
        <input
          id="launch-site"
          name="currentSiteUrl"
          type="url"
          defaultValue={brief?.currentSiteUrl ?? ''}
          className={INPUT_CLASS}
          {...describedBy('launch-site', errors.currentSiteUrl)}
        />
      </Field>
      <Field
        id="launch-constraints"
        label="ข้อจำกัด (บรรทัดละข้อ ไม่เกิน 10 ข้อ)"
        error={errors.constraints}
      >
        <textarea
          id="launch-constraints"
          name="constraints"
          rows={3}
          defaultValue={brief?.constraints.join('\n') ?? ''}
          className={INPUT_CLASS}
          {...describedBy('launch-constraints', errors.constraints)}
        />
      </Field>
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : kind === 'scope' ? 'บันทึกขอบเขตงานวิจัย' : 'บันทึกโจทย์'}
      </Button>
      <FormNotice state={state} />
    </form>
  );
}

/** Approve or reject the submitted Research Dossier, with an optional note. */
export function ResearchDecisionForm({
  action,
}: {
  readonly action: FormAction<FormState>;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const error = fieldError(state, 'note');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-2"
      aria-label="อนุมัติงานวิจัยแบรนด์"
      noValidate
    >
      <Field id="research-note" label="หมายเหตุ (ไม่บังคับ)" error={error}>
        <textarea
          id="research-note"
          name="note"
          rows={2}
          maxLength={500}
          className={INPUT_CLASS}
          {...describedBy('research-note', error)}
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" name="decision" value="approve" disabled={pending}>
          อนุมัติงานวิจัย
        </Button>
        <Button type="submit" name="decision" value="reject" variant="secondary" disabled={pending}>
          ไม่อนุมัติ
        </Button>
      </div>
      <FormNotice state={state} />
    </form>
  );
}

/** Reopen approved research, with a reason from the list. */
export function ResearchReopenForm({
  action,
}: {
  readonly action: FormAction<FormState>;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-2"
      aria-label="เปิดงานวิจัยกลับมาแก้"
      noValidate
    >
      <Field id="research-reopen-reason" label="เหตุผล" error={fieldError(state, 'reason')}>
        <select id="research-reopen-reason" name="reason" className={INPUT_CLASS}>
          {REOPEN_REASONS.map((reason) => (
            <option key={reason} value={reason}>
              {reopenReasonLabel(reason)}
            </option>
          ))}
        </select>
      </Field>
      <Button type="submit" variant="secondary" disabled={pending}>
        เปิดงานวิจัยกลับมาแก้
      </Button>
      <FormNotice state={state} />
    </form>
  );
}

/** Go back to intake or research, with a reason from the list (§8.15.2). */
export function ReopenForm({ action }: { readonly action: FormAction<FormState> }): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const error = fieldError(state, 'note');
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-2" aria-label="ย้อนขั้น" noValidate>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field id="reopen-to" label="ย้อนไปขั้น" error={fieldError(state, 'to')}>
          <select id="reopen-to" name="to" defaultValue="research" className={INPUT_CLASS}>
            <option value="research">รองานวิจัยแบรนด์</option>
            <option value="intake">รับโจทย์ (Intake)</option>
          </select>
        </Field>
        <Field id="reopen-reason" label="เหตุผล" error={fieldError(state, 'reason')}>
          <select id="reopen-reason" name="reason" className={INPUT_CLASS}>
            {REOPEN_REASONS.map((reason) => (
              <option key={reason} value={reason}>
                {reopenReasonLabel(reason)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field id="reopen-note" label="หมายเหตุ (ไม่บังคับ)" error={error}>
        <input
          id="reopen-note"
          name="note"
          maxLength={500}
          className={INPUT_CLASS}
          {...describedBy('reopen-note', error)}
        />
      </Field>
      <Button type="submit" variant="secondary" disabled={pending}>
        ย้อนขั้น
      </Button>
      <FormNotice state={state} />
    </form>
  );
}

/** Waive the site performance baseline with a reason. */
export function WaiverForm({ action }: { readonly action: FormAction<FormState> }): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const error = fieldError(state, 'reason');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-2"
      aria-label="ยกเว้นการวัดความเร็ว"
      noValidate
    >
      <Field id="waiver-reason" label="เหตุผลที่ไม่วัดความเร็วเว็บเดิม" error={error}>
        <input
          id="waiver-reason"
          name="reason"
          maxLength={500}
          className={INPUT_CLASS}
          {...describedBy('waiver-reason', error)}
        />
      </Field>
      <Button type="submit" variant="secondary" disabled={pending}>
        บันทึกการยกเว้น
      </Button>
      <FormNotice state={state} />
    </form>
  );
}

/** Measure the current site on mobile or desktop. */
export function PerformanceRunForm({
  action,
}: {
  readonly action: FormAction<FormState>;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-2" aria-label="วัดความเร็วเว็บ">
      <div className="flex gap-2">
        <Button type="submit" name="strategy" value="mobile" disabled={pending}>
          วัดบนมือถือ
        </Button>
        <Button
          type="submit"
          name="strategy"
          value="desktop"
          variant="secondary"
          disabled={pending}
        >
          วัดบนเดสก์ท็อป
        </Button>
      </div>
      <FormNotice state={state} />
    </form>
  );
}
