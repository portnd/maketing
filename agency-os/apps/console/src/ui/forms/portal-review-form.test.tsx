// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../../server/actions/form-state';
import { PortalReviewForm } from './portal-review-form';

afterEach(cleanup);

function actionReturning(state: FormState) {
  const seen: Record<string, FormDataEntryValue>[] = [];
  const action = vi.fn((_previous: FormState, form: FormData) => {
    seen.push(Object.fromEntries(form.entries()));
    return Promise.resolve(state);
  });
  return { action, seen };
}

describe('PortalReviewForm', () => {
  it('approves in one press', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'อนุมัติแล้ว' });
    render(
      <PortalReviewForm
        action={action}
        idPrefix="c1"
        changesHint="ทีมจะแก้ตามนี้"
        approveLabel="อนุมัติทั้งชุด"
      />,
    );
    await user.click(screen.getByRole('button', { name: 'อนุมัติทั้งชุด' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'อนุมัติแล้ว');
    expect(seen[0]).toEqual({ decision: 'approve' });
  });

  it('asks what to fix before sending, and closes once it is sent', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'ส่งแล้ว' });
    render(
      <PortalReviewForm
        action={action}
        idPrefix="p1"
        changesHint="ทีมจะร่างใหม่"
        example="เช่น ภาพที่ 3"
      />,
    );
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    const box = screen.getByLabelText('อยากให้แก้ตรงไหน');
    expect(document.activeElement).toBe(box);
    expect(screen.getByPlaceholderText('เช่น ภาพที่ 3')).toBe(box);
    expect(screen.getByText('ทีมจะร่างใหม่')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    expect(screen.queryByLabelText('อยากให้แก้ตรงไหน')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    await user.type(screen.getByLabelText('อยากให้แก้ตรงไหน'), 'เปลี่ยนรูป');
    await user.click(screen.getByRole('button', { name: 'ส่งให้ทีมแก้' }));
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(seen).toEqual([{ comment: 'เปลี่ยนรูป', decision: 'request_changes' }]);
    expect(screen.queryByLabelText('อยากให้แก้ตรงไหน')).toBeNull();
  });

  it('keeps the words and shows the error on the field', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { comment: 'ยาวเกินไป' },
    });
    render(<PortalReviewForm action={action} idPrefix="p1" changesHint="ทีมจะร่างใหม่" />);
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    await user.type(screen.getByLabelText('อยากให้แก้ตรงไหน'), 'ก');
    await user.click(screen.getByRole('button', { name: 'ส่งให้ทีมแก้' }));
    expect(await screen.findByText('ยาวเกินไป')).toBeTruthy();
    const field = screen.getByLabelText<HTMLTextAreaElement>('อยากให้แก้ตรงไหน');
    expect(field.value).toBe('ก');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBe('p1-comment-error');
  });
});
