'use client';

import { useState, type ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import {
  MAX_NOTE_CHARS,
  MAX_PROPOSAL_VALIDITY_DAYS,
  MAX_SPEND_CAPS,
  RESUME_REASONS,
  STOP_REASONS,
} from '../../server/actions/media-inputs';
import type { Guardrails, KillSwitch } from '../../server/api/media-client';
import { minorDigits } from '../../server/money';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { ADS_MANAGER_NOTE, killSwitchReasonLabel } from '../media-labels';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/** Minor units back to what a person types (`500000` THB → `5000.00`). */
export function toMajorText(amountMinor: number, currency: string): string {
  const digits = minorDigits(currency);
  if (digits === 0) return String(amountMinor);
  const text = String(amountMinor).padStart(digits + 1, '0');
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

/** Basis points back to a percent as typed (`3000` → `30`, `1250` → `12.5`). */
export function toPercentText(bp: number): string {
  const whole = Math.trunc(bp / 100);
  const cents = bp % 100;
  if (cents === 0) return String(whole);
  const fraction = String(cents).padStart(2, '0');
  return `${String(whole)}.${fraction.endsWith('0') ? fraction.slice(0, 1) : fraction}`;
}

export interface CampaignChoice {
  readonly campaignId: string;
  readonly campaignName: string;
}

/**
 * The guardrails (ADR 0042): how much one proposal may change a campaign's daily budget, how long
 * a proposal stays valid, the daily and monthly cap per currency and the campaigns that proposals
 * may touch. Loosening them is approving more spend, so the API requires media.approve.
 */
export function GuardrailsForm({
  action,
  guardrails,
  campaigns,
}: {
  readonly action: FormAction<FormState>;
  readonly guardrails: Guardrails;
  /** Campaigns seen in the last 28 days plus every id already allowed. */
  readonly campaigns: readonly CampaignChoice[];
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action, undefined, null);
  const allowed = new Set(guardrails.allowedCampaignIds);
  const capRows = [
    ...guardrails.spendCaps,
    ...(guardrails.spendCaps.length < MAX_SPEND_CAPS ? [undefined] : []),
  ];
  const maxChangeError = fieldError(state, 'maxChangeBp');
  const validityError = fieldError(state, 'proposalValidityDays');
  const campaignsError = fieldError(state, 'extraCampaignIds');
  const capsError =
    fieldError(state, 'spendCaps') ??
    capRows.map((_, index) => fieldError(state, `spendCaps.${String(index)}`)).find(Boolean);
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-4"
      aria-label="ขอบเขตการใช้งบ"
      noValidate
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="guardrails-max-change"
          label="ปรับงบต่อแคมเปญได้ไม่เกิน (%)"
          hint="ของงบต่อวันปัจจุบัน ต่อข้อเสนอหนึ่งครั้ง เช่น 30"
          error={maxChangeError}
        >
          <input
            id="guardrails-max-change"
            name="maxChangePercent"
            inputMode="decimal"
            defaultValue={toPercentText(guardrails.maxChangeBp)}
            className={INPUT_CLASS}
            {...describedBy('guardrails-max-change', maxChangeError)}
          />
        </Field>
        <Field
          id="guardrails-validity"
          label="ข้อเสนอมีอายุ (วัน)"
          hint={`1–${String(MAX_PROPOSAL_VALIDITY_DAYS)} วัน หลังส่งขออนุมัติ`}
          error={validityError}
        >
          <input
            id="guardrails-validity"
            name="proposalValidityDays"
            inputMode="numeric"
            defaultValue={String(guardrails.proposalValidityDays)}
            className={INPUT_CLASS}
            {...describedBy('guardrails-validity', validityError)}
          />
        </Field>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-800">เพดานงบต่อสกุลเงิน</legend>
        <p className="text-xs text-slate-500">
          จำนวนเงินเป็นหน่วยหลัก (บาท) เว้นว่างทั้งแถวเพื่อลบเพดานนั้น ไม่มีเพดานของสกุลเงินใด
          ระบบจะไม่รับข้อเสนอในสกุลนั้น
        </p>
        {capRows.map((cap, index) => (
          <div key={cap?.currency ?? `new-${String(index)}`} className="grid grid-cols-3 gap-2">
            <input
              aria-label={`สกุลเงิน แถว ${String(index + 1)}`}
              name="capCurrency"
              defaultValue={cap?.currency ?? ''}
              placeholder="THB"
              maxLength={3}
              className={INPUT_CLASS}
            />
            <input
              aria-label={`เพดานรายวัน แถว ${String(index + 1)}`}
              name="capDaily"
              inputMode="decimal"
              defaultValue={cap === undefined ? '' : toMajorText(cap.dailyCapMinor, cap.currency)}
              placeholder="รายวัน"
              className={INPUT_CLASS}
            />
            <input
              aria-label={`เพดานรายเดือน แถว ${String(index + 1)}`}
              name="capMonthly"
              inputMode="decimal"
              defaultValue={cap === undefined ? '' : toMajorText(cap.monthlyCapMinor, cap.currency)}
              placeholder="รายเดือน"
              className={INPUT_CLASS}
            />
          </div>
        ))}
        {capsError === undefined ? null : <p className="text-xs text-red-700">{capsError}</p>}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-800">แคมเปญที่อนุญาตให้เสนอปรับงบ</legend>
        {campaigns.length === 0 ? (
          <p className="text-xs text-slate-500">ยังไม่พบแคมเปญใน 28 วันที่ผ่านมา</p>
        ) : (
          <ul className="grid gap-1 sm:grid-cols-2">
            {campaigns.map((campaign) => (
              <li key={campaign.campaignId}>
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    name="campaignId"
                    value={campaign.campaignId}
                    defaultChecked={allowed.has(campaign.campaignId)}
                    className="mt-1"
                  />
                  <span>
                    {campaign.campaignName}
                    <span className="block text-xs text-slate-500">{campaign.campaignId}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <Field
          id="guardrails-extra-campaigns"
          label="รหัสแคมเปญอื่น"
          hint="คั่นด้วยจุลภาคหรือขึ้นบรรทัดใหม่ ใช้กับแคมเปญที่ยังไม่มีข้อมูลในช่วงนี้"
          error={campaignsError}
        >
          <textarea
            id="guardrails-extra-campaigns"
            name="extraCampaignIds"
            rows={2}
            className={INPUT_CLASS}
            {...describedBy('guardrails-extra-campaigns', campaignsError)}
          />
        </Field>
      </fieldset>

      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'บันทึกขอบเขต'}
      </Button>
      <FormNotice state={state} />
    </form>
  );
}

/**
 * Stops or resumes the brand's kill switch with an in-page confirmation (never `confirm()`):
 * the first button only opens the panel; the change needs a reason from the closed list and the
 * confirm button, whose value the action checks. The panel says plainly that v1 records the
 * instruction and someone must also pause the campaigns in Ads Manager.
 */
export function KillSwitchForm({
  action,
  killSwitch,
}: {
  readonly action: FormAction<FormState>;
  readonly killSwitch: KillSwitch;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  // The panel stays open until a change is recorded: a success that arrives after it was opened
  // closes it (the page then re-renders with the new state); an error keeps it open.
  const [openedWith, setOpenedWith] = useState<FormState | undefined>(undefined);
  const confirming =
    openedWith !== undefined && !(state.status === 'success' && state !== openedWith);
  const stopping = killSwitch.state === 'active';
  const reasons = stopping ? STOP_REASONS : RESUME_REASONS;
  const reasonError = fieldError(state, 'reason') ?? fieldError(state, 'confirm');
  if (!confirming) {
    return (
      <div className="space-y-2">
        <Button
          type="button"
          variant={stopping ? 'danger' : 'secondary'}
          onClick={() => {
            setOpenedWith(state);
          }}
        >
          {stopping ? 'หยุดโฆษณาทั้งหมด' : 'เปิดรับข้อเสนองบอีกครั้ง'}
        </Button>
        <FormNotice state={state} />
      </div>
    );
  }
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      aria-label={stopping ? 'ยืนยันหยุดโฆษณา' : 'ยืนยันเปิดรับข้อเสนองบ'}
      className={`space-y-3 rounded-md border p-3 ${stopping ? 'border-red-200 bg-red-50' : 'border-slate-200 bg-slate-50'}`}
      noValidate
    >
      <input type="hidden" name="state" value={stopping ? 'stopped' : 'active'} />
      <p className={`text-sm ${stopping ? 'text-red-900' : 'text-slate-800'}`}>
        {stopping
          ? 'ยืนยันหยุดโฆษณาของแบรนด์นี้: ระบบจะไม่รับข้อเสนองบใหม่ และข้อเสนอที่รออยู่จะอนุมัติไม่ได้'
          : 'ยืนยันเปิดรับข้อเสนองบอีกครั้ง: แคมเปญใน Ads Manager จะไม่เปิดเอง ต้องเปิดด้วยตัวเอง'}
      </p>
      {stopping ? <p className="text-sm font-medium text-red-900">{ADS_MANAGER_NOTE}</p> : null}
      <Field
        id="kill-switch-reason"
        label={stopping ? 'เหตุผลที่หยุด' : 'เหตุผลที่เปิดอีกครั้ง'}
        error={reasonError}
      >
        <select
          id="kill-switch-reason"
          name="reason"
          defaultValue=""
          className={INPUT_CLASS}
          {...describedBy('kill-switch-reason', reasonError)}
        >
          <option value="" disabled>
            เลือกเหตุผล
          </option>
          {reasons.map((reason) => (
            <option key={reason} value={reason}>
              {killSwitchReasonLabel(reason)}
            </option>
          ))}
        </select>
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          name="confirm"
          value="yes"
          variant={stopping ? 'danger' : 'primary'}
          disabled={pending}
        >
          {pending ? 'กำลังบันทึก…' : stopping ? 'ยืนยันหยุดโฆษณา' : 'ยืนยันเปิดรับข้อเสนองบ'}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={() => {
            setOpenedWith(undefined);
          }}
        >
          ยกเลิก
        </Button>
      </div>
      <FormNotice state={state} />
    </form>
  );
}

/** Approve or reject a pending budget proposal; rejecting needs a reason. */
export function ProposalDecisionForm({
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
      aria-label="ตัดสินข้อเสนอปรับงบ"
      noValidate
    >
      <Field id="proposal-decision-note" label="หมายเหตุ" hint="จำเป็นเมื่อไม่อนุมัติ" error={error}>
        <textarea
          id="proposal-decision-note"
          name="note"
          rows={2}
          maxLength={MAX_NOTE_CHARS}
          className={INPUT_CLASS}
          {...describedBy('proposal-decision-note', error)}
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" name="decision" value="approve" disabled={pending}>
          อนุมัติ
        </Button>
        <Button type="submit" name="decision" value="reject" variant="secondary" disabled={pending}>
          ไม่อนุมัติ
        </Button>
      </div>
      <FormNotice state={state} />
    </form>
  );
}

/** Records that a person changed the budgets in Ads Manager, and what they changed. */
export function MarkAppliedForm({ action }: { readonly action: FormAction<FormState> }): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const error = fieldError(state, 'note');
  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="space-y-2"
      aria-label="บันทึกว่าปรับงบแล้ว"
      noValidate
    >
      <Field
        id="proposal-applied-note"
        label="ปรับอะไรใน Ads Manager"
        hint="เช่น ปรับงบแคมเปญ A เป็น 1,300 บาท/วัน เมื่อ 10:30"
        error={error}
      >
        <textarea
          id="proposal-applied-note"
          name="note"
          rows={2}
          maxLength={MAX_NOTE_CHARS}
          className={INPUT_CLASS}
          {...describedBy('proposal-applied-note', error)}
        />
      </Field>
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'บันทึกว่าปรับใน Ads Manager แล้ว'}
      </Button>
      <FormNotice state={state} />
    </form>
  );
}
