// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HelperKeyState } from '../../server/actions/content-production-handlers';
import { ConnectHelperForm, HelperKeyNotice } from './helper-forms';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const KEY = 'k'.repeat(43);
const CONNECTED: HelperKeyState = {
  status: 'connected',
  message: 'เชื่อม "Mac" แล้ว',
  name: 'Mac',
  token: KEY,
};

describe('HelperKeyNotice', () => {
  it('shows the key once, says so, and copies it', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    render(<HelperKeyNotice state={CONNECTED} />);
    expect(screen.getByLabelText<HTMLInputElement>('รหัสของเครื่อง').value).toBe(KEY);
    expect(screen.getByRole('status').textContent).toContain('ใช้ครั้งเดียว ปิดหน้านี้แล้วจะไม่เห็นอีก');
    await user.click(screen.getByRole('button', { name: 'คัดลอกรหัส' }));
    expect(writeText).toHaveBeenCalledWith(KEY);
    expect(await screen.findByRole('button', { name: 'คัดลอกแล้ว' })).toBeTruthy();
  });

  it('says how to copy by hand when the browser does not allow it', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    render(<HelperKeyNotice state={CONNECTED} />);
    await user.click(screen.getByRole('button', { name: 'คัดลอกรหัส' }));
    expect(await screen.findByText('คัดลอกไม่ได้ ลองเลือกรหัสแล้วคัดลอกเอง')).toBeTruthy();
    const input = screen.getByLabelText<HTMLInputElement>('รหัสของเครื่อง');
    await user.click(input);
    expect(input.selectionEnd).toBe(KEY.length);
  });

  it('falls back to the usual notice for other states', () => {
    render(<HelperKeyNotice state={{ status: 'error', message: 'ผิดพลาด' }} />);
    expect(screen.getByRole('alert').textContent).toBe('ผิดพลาด');
  });
});

describe('ConnectHelperForm', () => {
  it('sends the name, then shows the key and clears the field', async () => {
    const user = userEvent.setup();
    const seen: Record<string, FormDataEntryValue>[] = [];
    const action = vi.fn((_previous: HelperKeyState, form: FormData) => {
      seen.push(Object.fromEntries(form.entries()));
      return Promise.resolve(CONNECTED);
    });
    render(<ConnectHelperForm action={action} />);
    const name = screen.getByLabelText<HTMLInputElement>('ชื่อเครื่อง');
    expect(name.placeholder).toBe('เครื่องที่มี Claude');
    await user.type(name, 'Mac');
    await user.click(screen.getByRole('button', { name: 'เชื่อมเครื่องที่มี Claude' }));
    expect(await screen.findByLabelText('รหัสของเครื่อง')).toBeTruthy();
    expect(seen).toEqual([{ name: 'Mac' }]);
    expect(name.value).toBe('');
  });

  it('says what is wrong with the name', async () => {
    const user = userEvent.setup();
    const action = vi.fn(() =>
      Promise.resolve<HelperKeyState>({
        status: 'error',
        message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
        fieldErrors: { name: 'ชื่อเครื่องยาวได้ไม่เกิน 80 ตัวอักษร' },
      }),
    );
    render(<ConnectHelperForm action={action} />);
    await user.click(screen.getByRole('button', { name: 'เชื่อมเครื่องที่มี Claude' }));
    expect(await screen.findByText('ชื่อเครื่องยาวได้ไม่เกิน 80 ตัวอักษร')).toBeTruthy();
    expect(screen.getByLabelText('ชื่อเครื่อง').getAttribute('aria-invalid')).toBe('true');
  });
});
