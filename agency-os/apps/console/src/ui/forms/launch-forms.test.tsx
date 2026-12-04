// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { programView, projectView } from '../../../test/launch-fixtures';
import type { FormState } from '../../server/actions/form-state';
import {
  IntakeForm,
  PerformanceRunForm,
  ReopenForm,
  ResearchDecisionForm,
  ResearchReopenForm,
  WaiverForm,
} from './launch-forms';

afterEach(cleanup);

type Seen = Record<string, FormDataEntryValue>;

function actionReturning(state: FormState) {
  const seen: Seen[] = [];
  const action = vi.fn((_previous: FormState, form: FormData) => {
    seen.push(Object.fromEntries(form.entries()));
    return Promise.resolve(state);
  });
  return { action, seen };
}

describe('IntakeForm', () => {
  it('starts empty with B2C ticked and submits what was typed', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'บันทึกแล้ว' });
    render(<IntakeForm action={action} brief={null} />);
    await user.type(screen.getByLabelText('เป้าหมายธุรกิจ (1–3 ข้อ บรรทัดละข้อ)'), 'เพิ่มการจอง');
    await user.type(screen.getByLabelText('ใครคือกลุ่ม B2C'), 'คนทำงาน');
    await user.click(screen.getByRole('button', { name: 'บันทึกโจทย์' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'บันทึกแล้ว');
    expect(seen[0]).toMatchObject({
      goals: 'เพิ่มการจอง',
      b2c: 'on',
      b2cConversion: 'booking_request',
      b2cDescription: 'คนทำงาน',
      b2bConversion: 'b2b_quote',
    });
    expect(seen[0]).not.toHaveProperty('b2b');
    // Every conversion an audience can have is offered; the API checks the brand's playbook.
    expect(
      Array.from(
        screen.getByLabelText<HTMLSelectElement>('Conversion หลักของ B2C').options,
        (option) => option.value,
      ),
    ).toEqual([
      'line_add',
      'booking_request',
      'quote_request',
      'phone_call',
      'form_lead',
      'purchase',
    ]);
    expect(
      Array.from(
        screen.getByLabelText<HTMLSelectElement>('Conversion หลักของ B2B').options,
        (option) => option.textContent,
      ),
    ).toEqual(['ขอใบเสนอราคา (องค์กร)', 'เพิ่มเพื่อน LINE', 'โทรติดต่อ', 'กรอกฟอร์มให้ติดต่อกลับ']);
    // A saved brief stays in the form.
    expect(screen.getByLabelText('ใครคือกลุ่ม B2C')).toHaveProperty('value', 'คนทำงาน');
  });

  it('fills in the saved brief and shows the server’s field errors', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: {
        goals: 'กรุณาใส่เป้าหมายอย่างน้อย 1 ข้อ',
        audiences: 'เลือกกลุ่มเป้าหมายอย่างน้อย 1 กลุ่ม',
        currentSiteUrl: 'เว็บเดิมต้องขึ้นต้นด้วย https://',
      },
    });
    render(<IntakeForm action={action} brief={projectView().brief} />);
    expect(screen.getByLabelText('ใครคือกลุ่ม B2B')).toHaveProperty('value', 'ฝ่าย HR');
    expect(screen.getByLabelText(/เว็บเดิม/)).toHaveProperty('value', 'https://brand.example/');
    expect(screen.getByLabelText(/ข้อจำกัด/)).toHaveProperty('value', 'ห้ามอ้างผลทางการแพทย์');
    await user.click(screen.getByRole('button', { name: 'บันทึกโจทย์' }));
    expect(await screen.findByText('กรุณาใส่เป้าหมายอย่างน้อย 1 ข้อ')).toBeTruthy();
    expect(screen.getByText('เลือกกลุ่มเป้าหมายอย่างน้อย 1 กลุ่ม')).toBeTruthy();
    expect(screen.getByText('เว็บเดิมต้องขึ้นต้นด้วย https://')).toBeTruthy();
  });

  it('keeps a brief without B2C unticked for B2C', () => {
    const brief = projectView().brief;
    if (brief === null) throw new Error('fixture');
    render(
      <IntakeForm
        action={actionReturning({ status: 'idle' }).action}
        brief={{
          ...brief,
          audiences: brief.audiences.filter((row) => row.audience === 'b2b'),
          currentSiteUrl: null,
        }}
      />,
    );
    expect(screen.getByRole('checkbox', { name: 'บุคคล (B2C)' })).toHaveProperty('checked', false);
    expect(screen.getByRole('checkbox', { name: /องค์กร \(B2B\)/ })).toHaveProperty('checked', true);
  });

  it('names itself the research scope when used for brand research', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'บันทึกแล้ว' });
    render(<IntakeForm action={action} brief={programView().scope} kind="scope" />);
    expect(screen.getByRole('form', { name: 'ขอบเขตงานวิจัยแบรนด์' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'บันทึกขอบเขตงานวิจัย' }));
    expect(seen[0]).toMatchObject({ goals: 'เพิ่มการจอง session ที่บ้าน', b2b: 'on' });
  });
});

describe('ResearchDecisionForm and ResearchReopenForm', () => {
  it('approves the dossier with a note', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'อนุมัติแล้ว' });
    render(<ResearchDecisionForm action={action} />);
    expect(screen.getByRole('form', { name: 'อนุมัติงานวิจัยแบรนด์' })).toBeTruthy();
    await user.type(screen.getByLabelText('หมายเหตุ (ไม่บังคับ)'), 'ครบ');
    await user.click(screen.getByRole('button', { name: 'อนุมัติงานวิจัย' }));
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(seen[0]).toEqual({ note: 'ครบ', decision: 'approve' });
  });

  it('rejects the dossier and shows a note error', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({
      status: 'error',
      message: 'x',
      fieldErrors: { note: 'หมายเหตุยาวได้ไม่เกิน 500 ตัวอักษร' },
    });
    render(<ResearchDecisionForm action={action} />);
    await user.click(screen.getByRole('button', { name: 'ไม่อนุมัติ' }));
    expect(await screen.findByText('หมายเหตุยาวได้ไม่เกิน 500 ตัวอักษร')).toBeTruthy();
    expect(seen[0]).toMatchObject({ decision: 'reject' });
  });

  it('reopens approved research with a reason from the list', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({
      status: 'error',
      message: 'x',
      fieldErrors: { reason: 'กรุณาเลือกเหตุผล' },
    });
    render(<ResearchReopenForm action={action} />);
    await user.selectOptions(screen.getByLabelText('เหตุผล'), 'quality_issue');
    await user.click(screen.getByRole('button', { name: 'เปิดงานวิจัยกลับมาแก้' }));
    expect(await screen.findByText('กรุณาเลือกเหตุผล')).toBeTruthy();
    expect(seen[0]).toEqual({ reason: 'quality_issue' });
  });
});

describe('ReopenForm, WaiverForm and PerformanceRunForm', () => {
  it('reopens to a stage with a reason', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'ย้อนขั้นแล้ว' });
    render(<ReopenForm action={action} />);
    await user.selectOptions(screen.getByLabelText('ย้อนไปขั้น'), 'intake');
    await user.selectOptions(screen.getByLabelText('เหตุผล'), 'brief_changed');
    await user.type(screen.getByLabelText('หมายเหตุ (ไม่บังคับ)'), 'ลูกค้าเปลี่ยนเป้า');
    await user.click(screen.getByRole('button', { name: 'ย้อนขั้น' }));
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(seen[0]).toEqual({ to: 'intake', reason: 'brief_changed', note: 'ลูกค้าเปลี่ยนเป้า' });
  });

  it('waives the performance baseline with a reason and shows its error', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({
      status: 'error',
      message: 'x',
      fieldErrors: { reason: 'เหตุผลต้องยาวอย่างน้อย 10 ตัวอักษร' },
    });
    render(<WaiverForm action={action} />);
    await user.type(screen.getByLabelText('เหตุผลที่ไม่วัดความเร็วเว็บเดิม'), 'สั้น');
    await user.click(screen.getByRole('button', { name: 'บันทึกการยกเว้น' }));
    expect(await screen.findByText('เหตุผลต้องยาวอย่างน้อย 10 ตัวอักษร')).toBeTruthy();
    expect(seen[0]).toEqual({ reason: 'สั้น' });
  });

  it('requests a measurement on mobile or desktop', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'เริ่มวัดแล้ว' });
    render(<PerformanceRunForm action={action} />);
    await user.click(screen.getByRole('button', { name: 'วัดบนเดสก์ท็อป' }));
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(seen[0]).toEqual({ strategy: 'desktop' });
  });
});
