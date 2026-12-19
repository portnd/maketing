// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../../server/actions/form-state';
import { MediaReviewSummary } from '../media-review';
import { MediaReviewForm } from './media-review-form';

afterEach(cleanup);

describe('MediaReviewForm', () => {
  const setup = (hasSound: boolean, state: FormState) => {
    const seen: Record<string, FormDataEntryValue>[] = [];
    const action = vi.fn((_previous: FormState, form: FormData) => {
      seen.push(Object.fromEntries(form.entries()));
      return Promise.resolve(state);
    });
    render(<MediaReviewForm hasSound={hasSound} action={action} />);
    return seen;
  };

  it('asks for a listen only when there is sound', async () => {
    const user = userEvent.setup();
    const seen = setup(true, { status: 'success', message: 'สื่อผ่านแล้ว' });
    await user.click(screen.getByRole('checkbox', { name: /ฟังจนจบแล้ว/ }));
    await user.click(screen.getByRole('button', { name: 'คุณภาพผ่าน' }));
    await screen.findByRole('status');
    expect(seen).toEqual([{ hasSound: 'yes', heard: 'yes', fix: '', verdict: 'pass' }]);
    cleanup();
    setup(false, { status: 'idle' });
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('shows what is missing at its field', async () => {
    const user = userEvent.setup();
    const fieldErrors = { heard: 'กรุณาฟังจนจบก่อน', fix: 'บอกว่าต้องแก้อะไร' };
    setup(true, { status: 'error', message: 'กรุณาตรวจสอบข้อมูลที่กรอก', fieldErrors });
    await user.click(screen.getByRole('button', { name: 'ให้แก้ก่อน' }));
    expect(await screen.findByText('กรุณาฟังจนจบก่อน')).toBeTruthy();
    expect(screen.getByText('บอกว่าต้องแก้อะไร')).toBeTruthy();
  });
});

describe('MediaReviewSummary', () => {
  it('says that no look is needed before the team (19 Dec 2026)', () => {
    render(<MediaReviewSummary review={{ status: 'missing', hasSound: false }} />);
    expect(screen.getByText('ไม่มีผลตรวจ')).toBeTruthy();
    expect(screen.getByText(/ไม่ต้องรอผลตรวจก่อนส่ง/)).toBeTruthy();
  });

  it('shows the scores, the sound, the note and what to fix', () => {
    const latest = {
      id: '01938f3e-0000-7000-8000-0000000000f1',
      assetIds: [],
      reviewer: 'agent' as const,
      scores: { idea: 4, typography: 2 },
      sound: 'bad' as const,
      passed: false,
      fixes: ['ขยายตัวหนังสือ'],
      note: 'ภาพสวย แต่อ่านยาก',
      createdAt: '2026-12-17T03:00:00.000Z',
    };
    const { rerender } = render(
      <MediaReviewSummary review={{ status: 'needs_work', hasSound: true, latest }} />,
    );
    expect(screen.getByLabelText('คะแนน').textContent).toBe('ไอเดีย4/5ตัวหนังสือ2/5');
    for (const text of ['ต้องแก้ก่อน', 'เสียงยังไม่ดี', 'ขยายตัวหนังสือ', 'ภาพสวย แต่อ่านยาก']) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    const { scores: _scores, note: _note, ...plain } = latest;
    const person = { ...plain, reviewer: 'person' as const, sound: 'none' as const, fixes: [] };
    rerender(<MediaReviewSummary review={{ status: 'passed', hasSound: false, latest: person }} />);
    expect(screen.getByText(/ตรวจโดยทีมงาน/)).toBeTruthy();
    expect(screen.queryByLabelText('สิ่งที่ต้องแก้')).toBeNull();
  });
});
