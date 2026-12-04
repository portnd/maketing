// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../../server/actions/form-state';
import { GrowthSettingsForm, LessonDecisionForm } from './growth-forms';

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

describe('LessonDecisionForm', () => {
  it('adopts a proposal with a note', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'บันทึกการอนุมัติแล้ว' });
    render(<LessonDecisionForm action={action} lessonId="l1" retiring={false} />);
    await user.type(screen.getByLabelText('หมายเหตุ (ไม่บังคับ)'), 'ดี');
    await user.click(screen.getByRole('button', { name: 'อนุมัติให้ใช้' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'บันทึกการอนุมัติแล้ว');
    expect(seen[0]).toEqual({ note: 'ดี', decision: 'approve' });
  });

  it('retires or keeps a stale lesson', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'ok' });
    render(<LessonDecisionForm action={action} lessonId="l2" retiring />);
    expect(screen.getByRole('form', { name: 'ตัดสินใจเลิกใช้บทเรียน' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'เลิกใช้' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'ใช้ต่อ (ยืนยันใหม่)' }));
    await screen.findByRole('status');
    expect(seen[0]).toMatchObject({ decision: 'reject' });
  });
});

describe('GrowthSettingsForm', () => {
  const SETTINGS = {
    landingPages: {
      default: 'https://brand.example/',
      line_add: null,
      booking_request: 'https://brand.example/book',
      quote_request: 'https://brand.example/survey',
      b2b_quote: null,
      phone_call: null,
      form_lead: null,
      purchase: null,
    },
    halfLifeWeeks: 6,
    staleAfterWeeks: 8,
  };

  it('fills what is saved and posts every field', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'บันทึกการตั้งค่าแล้ว' });
    render(<GrowthSettingsForm action={action} settings={SETTINGS} />);
    expect(screen.getByLabelText<HTMLInputElement>('หน้าขอจอง').value).toBe(
      'https://brand.example/book',
    );
    expect(screen.getByLabelText<HTMLInputElement>('หน้าเพิ่มเพื่อน LINE').value).toBe('');
    expect(screen.getByLabelText<HTMLInputElement>('หน้าขอใบเสนอราคา / นัดสำรวจ').value).toBe(
      'https://brand.example/survey',
    );
    for (const label of ['หน้าโทรติดต่อ', 'หน้าฟอร์มให้ติดต่อกลับ', 'หน้าสั่งซื้อ']) {
      expect(screen.getByLabelText<HTMLInputElement>(label).value).toBe('');
    }
    await user.clear(screen.getByLabelText('ครึ่งชีวิตของผลลัพธ์ (สัปดาห์)'));
    await user.type(screen.getByLabelText('ครึ่งชีวิตของผลลัพธ์ (สัปดาห์)'), '4');
    await user.click(screen.getByRole('button', { name: 'บันทึกการตั้งค่า' }));
    await screen.findByRole('status');
    expect(seen[0]).toEqual({
      default: 'https://brand.example/',
      line_add: '',
      booking_request: 'https://brand.example/book',
      quote_request: 'https://brand.example/survey',
      b2b_quote: '',
      phone_call: '',
      form_lead: '',
      purchase: '',
      halfLifeWeeks: '4',
      staleAfterWeeks: '8',
    });
    expect(screen.getByLabelText<HTMLInputElement>('ครึ่งชีวิตของผลลัพธ์ (สัปดาห์)').value).toBe('4');
  });

  it('shows field errors on the right field', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { 'landingPages.default': 'หน้า landing ต้องขึ้นต้นด้วย https://' },
    });
    render(<GrowthSettingsForm action={action} settings={SETTINGS} />);
    await user.click(screen.getByRole('button', { name: 'บันทึกการตั้งค่า' }));
    expect(await screen.findByText('หน้า landing ต้องขึ้นต้นด้วย https://')).toBeTruthy();
    expect(screen.getByLabelText('หน้า landing หลัก').getAttribute('aria-invalid')).toBe('true');
  });
});
