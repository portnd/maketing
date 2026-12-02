// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../../server/actions/form-state';
import { scaleDecimal } from '../../server/actions/media-inputs';
import type { Guardrails } from '../../server/api/media-client';
import {
  GuardrailsForm,
  KillSwitchForm,
  MarkAppliedForm,
  ProposalDecisionForm,
  toMajorText,
  toPercentText,
} from './media-forms';

afterEach(cleanup);

type Seen = Record<string, FormDataEntryValue | FormDataEntryValue[]>;

function actionReturning(state: FormState) {
  const seen: Seen[] = [];
  const action = vi.fn((_previous: FormState, form: FormData) => {
    seen.push({
      ...Object.fromEntries(form.entries()),
      campaignId: form.getAll('campaignId'),
      capCurrency: form.getAll('capCurrency'),
    });
    return Promise.resolve(state);
  });
  return { action, seen };
}

const GUARDRAILS: Guardrails = {
  configured: true,
  maxChangeBp: 3_000,
  proposalValidityDays: 7,
  spendCaps: [{ currency: 'THB', dailyCapMinor: 500_000, monthlyCapMinor: 15_000_000 }],
  allowedCampaignIds: ['120000000001'],
  killSwitch: { state: 'active' },
};

describe('money and percent text', () => {
  it.each<[number, string, string]>([
    [500_000, 'THB', '5000.00'],
    [5, 'THB', '0.05'],
    [1_000, 'JPY', '1000'],
  ])('%i %s reads as %s', (minor, currency, text) => {
    expect(toMajorText(minor, currency)).toBe(text);
  });

  it.each<[number, string]>([
    [3_000, '30'],
    [1_250, '12.5'],
    [1, '0.01'],
    [10_000, '100'],
  ])('%i bp reads as %s%%', (bp, text) => {
    expect(toPercentText(bp)).toBe(text);
  });

  it('round-trips with the form parser: what is shown is what is saved', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000_000_000 }), (minor) => {
        expect(scaleDecimal(toMajorText(minor, 'THB'), 2)).toBe(minor);
      }),
    );
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 10_000 }), (bp) => {
        expect(scaleDecimal(toPercentText(bp), 2)).toBe(bp);
      }),
    );
  });
});

describe('GuardrailsForm', () => {
  it('shows the saved values and sends the ticked campaigns with the caps', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'บันทึกแล้ว' });
    render(
      <GuardrailsForm
        action={action}
        guardrails={GUARDRAILS}
        campaigns={[
          { campaignId: '120000000001', campaignName: 'Leads - Bangkok' },
          { campaignId: '120000000002', campaignName: 'Retargeting' },
        ]}
      />,
    );
    expect(screen.getByLabelText('ปรับงบต่อแคมเปญได้ไม่เกิน (%)')).toHaveProperty('value', '30');
    expect(screen.getByLabelText('เพดานรายวัน แถว 1')).toHaveProperty('value', '5000.00');
    expect(screen.getByLabelText('สกุลเงิน แถว 2')).toHaveProperty('value', '');
    await user.click(screen.getByLabelText(/Retargeting/));
    await user.click(screen.getByRole('button', { name: 'บันทึกขอบเขต' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'บันทึกแล้ว');
    expect(seen[0]).toMatchObject({
      maxChangePercent: '30',
      proposalValidityDays: '7',
      campaignId: ['120000000001', '120000000002'],
      capCurrency: ['THB', ''],
    });
  });

  it('shows a cap row error the action returns', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { 'spendCaps.0': 'เพดานรายเดือนของ THB ต้องไม่น้อยกว่าเพดานรายวัน' },
    });
    render(<GuardrailsForm action={action} guardrails={GUARDRAILS} campaigns={[]} />);
    expect(screen.getByText('ยังไม่พบแคมเปญใน 28 วันที่ผ่านมา')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'บันทึกขอบเขต' }));
    expect(await screen.findByText('เพดานรายเดือนของ THB ต้องไม่น้อยกว่าเพดานรายวัน')).toBeTruthy();
  });
});

describe('KillSwitchForm', () => {
  it('asks in the page before stopping, says to pause in Ads Manager, and sends the confirmation', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm');
    const { action, seen } = actionReturning({ status: 'success', message: 'บันทึกคำสั่งหยุดแล้ว' });
    render(<KillSwitchForm action={action} killSwitch={{ state: 'active' }} />);
    expect(screen.queryByLabelText('เหตุผลที่หยุด')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'หยุดโฆษณาทั้งหมด' }));
    expect(action).not.toHaveBeenCalled();
    expect(screen.getByText(/ต้องเข้าไปหยุดแคมเปญใน Meta Ads Manager/)).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('เหตุผลที่หยุด'), 'overspend');
    await user.click(screen.getByRole('button', { name: 'ยืนยันหยุดโฆษณา' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'บันทึกคำสั่งหยุดแล้ว');
    expect(seen[0]).toMatchObject({ state: 'stopped', reason: 'overspend', confirm: 'yes' });
    expect(confirmSpy).not.toHaveBeenCalled();
    // The panel closes after the change is recorded.
    expect(screen.queryByLabelText('เหตุผลที่หยุด')).toBeNull();
  });

  it('can be cancelled without calling the action', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({ status: 'success', message: 'x' });
    render(<KillSwitchForm action={action} killSwitch={{ state: 'active' }} />);
    await user.click(screen.getByRole('button', { name: 'หยุดโฆษณาทั้งหมด' }));
    await user.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    expect(screen.getByRole('button', { name: 'หยุดโฆษณาทั้งหมด' })).toBeTruthy();
    expect(action).not.toHaveBeenCalled();
  });

  it('resumes with a resume reason only', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'เปิดแล้ว' });
    render(
      <KillSwitchForm
        action={action}
        killSwitch={{
          state: 'stopped',
          reason: 'overspend',
          changedAt: '2026-12-01T03:00:00.000Z',
        }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'เปิดรับข้อเสนองบอีกครั้ง' }));
    const options = Array.from(
      screen.getByLabelText<HTMLSelectElement>('เหตุผลที่เปิดอีกครั้ง').options,
    ).map((option) => option.value);
    expect(options).toEqual(['', 'issue_resolved', 'client_request', 'other']);
    await user.selectOptions(screen.getByLabelText('เหตุผลที่เปิดอีกครั้ง'), 'issue_resolved');
    await user.click(screen.getByRole('button', { name: 'ยืนยันเปิดรับข้อเสนองบ' }));
    await vi.waitFor(() => {
      expect(seen).toHaveLength(1);
    });
    expect(seen[0]).toMatchObject({ state: 'active', reason: 'issue_resolved', confirm: 'yes' });
  });

  it('keeps the panel open with the error when the reason is missing', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { reason: 'กรุณาเลือกเหตุผลที่หยุดโฆษณา' },
    });
    render(<KillSwitchForm action={action} killSwitch={{ state: 'active' }} />);
    await user.click(screen.getByRole('button', { name: 'หยุดโฆษณาทั้งหมด' }));
    await user.click(screen.getByRole('button', { name: 'ยืนยันหยุดโฆษณา' }));
    expect(await screen.findByText('กรุณาเลือกเหตุผลที่หยุดโฆษณา')).toBeTruthy();
    expect(screen.getByLabelText('เหตุผลที่หยุด')).toBeTruthy();
  });
});

describe('ProposalDecisionForm and MarkAppliedForm', () => {
  it('approves or rejects with the note', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'ok' });
    render(<ProposalDecisionForm action={action} />);
    await user.click(screen.getByRole('button', { name: 'อนุมัติ' }));
    await user.type(screen.getByLabelText('หมายเหตุ'), 'รออีกสัปดาห์');
    await user.click(screen.getByRole('button', { name: 'ไม่อนุมัติ' }));
    await vi.waitFor(() => {
      expect(seen).toHaveLength(2);
    });
    expect(seen.map((entry) => [entry['decision'], entry['note']])).toEqual([
      ['approve', ''],
      ['reject', 'รออีกสัปดาห์'],
    ]);
  });

  it('records what was changed in Ads Manager', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'บันทึกแล้ว' });
    render(<MarkAppliedForm action={action} />);
    await user.type(screen.getByLabelText('ปรับอะไรใน Ads Manager'), 'ปรับ A เป็น 1,300');
    await user.click(screen.getByRole('button', { name: 'บันทึกว่าปรับใน Ads Manager แล้ว' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'บันทึกแล้ว');
    expect(seen[0]).toMatchObject({ note: 'ปรับ A เป็น 1,300' });
  });
});
