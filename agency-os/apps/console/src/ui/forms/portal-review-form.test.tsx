// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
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
  it('approves with an optional comment and clears after success', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'อนุมัติแล้ว' });
    render(<PortalReviewForm action={action} idPrefix="c1" changesHint="ทีมจะแก้ตามนี้" />);
    await user.type(screen.getByLabelText('ความเห็นถึงทีมงาน'), 'ดีมาก');
    await user.click(screen.getByRole('button', { name: 'อนุมัติ' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'อนุมัติแล้ว');
    expect(seen[0]).toEqual({ comment: 'ดีมาก', decision: 'approve' });
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLTextAreaElement>('ความเห็นถึงทีมงาน').value).toBe('');
    });
  });

  it('asks for changes and shows the comment error on the field, keeping nothing lost', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { comment: 'กรุณาบอกว่าต้องแก้ไขอะไร' },
    });
    render(<PortalReviewForm action={action} idPrefix="p1" changesHint="ทีมจะร่างใหม่" />);
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    expect(await screen.findByText('กรุณาบอกว่าต้องแก้ไขอะไร')).toBeTruthy();
    expect(seen[0]).toEqual({ comment: '', decision: 'request_changes' });
    const field = screen.getByLabelText('ความเห็นถึงทีมงาน');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBe('p1-comment-error');
    expect(screen.getByText('ทีมจะร่างใหม่')).toBeTruthy();
  });
});
