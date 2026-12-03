// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../../server/actions/form-state';
import { PersonaDecisionForm } from './insight-forms';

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

describe('PersonaDecisionForm', () => {
  it('confirms a persona with a note', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'ยืนยันแล้ว' });
    render(<PersonaDecisionForm action={action} personaId="p1" reconfirming={false} />);
    expect(screen.getByRole('form', { name: 'ยืนยันกลุ่มลูกค้า' })).toBeTruthy();
    await user.type(screen.getByLabelText('หมายเหตุ (ไม่บังคับ)'), 'ตรงกับลูกค้าจริง');
    await user.click(screen.getByRole('button', { name: 'ยืนยันกลุ่มนี้' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'ยืนยันแล้ว');
    expect(seen[0]).toEqual({ note: 'ตรงกับลูกค้าจริง', decision: 'approve' });
  });

  it('names the re-confirmation buttons and shows a field error from the server', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูล',
      fieldErrors: { note: 'หมายเหตุยาวได้ไม่เกิน 2,000 ตัวอักษร' },
    });
    render(<PersonaDecisionForm action={action} personaId="p2" reconfirming />);
    expect(screen.getByRole('button', { name: 'ยืนยันอีกครั้ง' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'ไม่ยืนยัน (เลิกใช้)' }));
    expect(await screen.findByText('หมายเหตุยาวได้ไม่เกิน 2,000 ตัวอักษร')).toBeTruthy();
    expect(seen[0]).toMatchObject({ decision: 'reject' });
  });
});
