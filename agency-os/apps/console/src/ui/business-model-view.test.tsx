// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../server/actions/form-state';
import { BusinessModelBadge, BusinessModelSummary } from './business-model-view';
import { BusinessModelForm } from './forms/business-model-form';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

describe('BusinessModelSummary', () => {
  it('shows the model and each claim pack', () => {
    render(
      <BusinessModelSummary
        brand={{ businessModel: 'quote_project', claimPacks: ['financial_return'] }}
      />,
    );
    expect(screen.getByText('งานโปรเจกต์ที่ต้องสำรวจและเสนอราคา')).toBeTruthy();
    expect(
      screen.getByText('ความคุ้มค่าทางการเงิน (ความประหยัดและการคืนทุนเป็นค่าประมาณเท่านั้น)'),
    ).toBeTruthy();
  });

  it('says a classified brand without packs has no special rules', () => {
    render(<BusinessModelSummary brand={{ businessModel: 'ecommerce', claimPacks: [] }} />);
    expect(screen.getByText('ไม่มีกฎเฉพาะ')).toBeTruthy();
  });

  it('says an unclassified brand keeps the legacy wellness rules', () => {
    render(<BusinessModelSummary brand={{ businessModel: null, claimPacks: [] }} />);
    expect(screen.getByText('ยังไม่ได้ระบุ (ใช้ค่าเดิมแบบบริการเวลเนส)')).toBeTruthy();
    expect(screen.getByText('สุขภาพและเวลเนส (ค่าเดิม)')).toBeTruthy();
  });
});

describe('BusinessModelBadge', () => {
  it('names the model, or warns that none is set', () => {
    render(<BusinessModelBadge brand={{ businessModel: 'ecommerce' }} />);
    expect(screen.getByText('ขายสินค้าออนไลน์')).toBeTruthy();
    cleanup();
    render(<BusinessModelBadge brand={{ businessModel: null }} />);
    expect(screen.getByText('ยังไม่ได้ระบุรูปแบบธุรกิจ')).toBeTruthy();
  });
});

describe('BusinessModelForm', () => {
  function actionReturning(state: FormState) {
    const seen: { model: FormDataEntryValue | null; packs: FormDataEntryValue[] }[] = [];
    const action = vi.fn((_previous: FormState, form: FormData) => {
      seen.push({ model: form.get('businessModel'), packs: form.getAll('claimPacks') });
      return Promise.resolve(state);
    });
    return { action, seen };
  }

  it('starts from what the brand has and submits the model with the ticked packs', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'บันทึกแล้ว' });
    render(
      <BusinessModelForm
        action={action}
        brand={{ businessModel: 'service_booking', claimPacks: ['health_wellness'] }}
      />,
    );
    const select = screen.getByLabelText<HTMLSelectElement>('รูปแบบธุรกิจ');
    expect(select.value).toBe('service_booking');
    expect(
      screen.getByLabelText<HTMLInputElement>('สุขภาพและเวลเนส (ห้ามอ้างผลทางการแพทย์)').checked,
    ).toBe(true);
    await user.selectOptions(select, 'quote_project');
    await user.click(screen.getByLabelText('สุขภาพและเวลเนส (ห้ามอ้างผลทางการแพทย์)'));
    await user.click(
      screen.getByLabelText('ความคุ้มค่าทางการเงิน (ความประหยัดและการคืนทุนเป็นค่าประมาณเท่านั้น)'),
    );
    await user.click(screen.getByRole('button', { name: 'บันทึกรูปแบบธุรกิจ' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'บันทึกแล้ว');
    expect(seen).toEqual([{ model: 'quote_project', packs: ['financial_return'] }]);
  });

  it('asks for a model when the brand has none and shows the field error', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { businessModel: 'กรุณาเลือกรูปแบบธุรกิจ' },
    });
    render(<BusinessModelForm action={action} brand={{ businessModel: null, claimPacks: [] }} />);
    expect(screen.getByLabelText<HTMLSelectElement>('รูปแบบธุรกิจ').value).toBe('');
    await user.click(screen.getByRole('button', { name: 'บันทึกรูปแบบธุรกิจ' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'กรุณาตรวจสอบข้อมูลที่กรอก');
    expect(screen.getByLabelText('รูปแบบธุรกิจ').getAttribute('aria-invalid')).toBe('true');
  });
});
