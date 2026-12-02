// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../../server/actions/form-state';
import { GapDocumentReviewForm, NameTopicForm } from './feedback-forms';

afterEach(cleanup);

type Seen = Record<string, FormDataEntryValue | FormDataEntryValue[]>;

function actionReturning(state: FormState) {
  const seen: Seen[] = [];
  const action = vi.fn((_previous: FormState, form: FormData) => {
    seen.push({
      ...Object.fromEntries(form.entries()),
      questionId: form.getAll('questionId'),
    });
    return Promise.resolve(state);
  });
  return { action, seen };
}

const Q1 = '01938f3e-0000-7000-8000-0000000000f1';
const Q2 = '01938f3e-0000-7000-8000-0000000000f2';

describe('NameTopicForm', () => {
  it('sends the name with every question of the group', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'ตั้งเรื่องแล้ว' });
    render(
      <NameTopicForm
        action={action}
        groupKey={Q1}
        questionIds={[Q1, Q2]}
        suggestedName="มีที่จอดรถไหม"
      />,
    );
    const name = screen.getByLabelText('ชื่อเรื่องที่เอกสารยังขาด');
    await user.clear(name);
    await user.type(name, 'ที่จอดรถ');
    await user.click(screen.getByRole('button', { name: 'ตั้งเป็นเรื่อง' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'ตั้งเรื่องแล้ว');
    expect(seen[0]).toMatchObject({ name: 'ที่จอดรถ', questionId: [Q1, Q2] });
  });

  it('shows the field error the action returns', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { name: 'กรุณาตั้งชื่อเรื่องที่เอกสารยังขาด' },
    });
    render(<NameTopicForm action={action} groupKey={Q1} questionIds={[Q1]} suggestedName="" />);
    await user.click(screen.getByRole('button', { name: 'ตั้งเป็นเรื่อง' }));
    expect(await screen.findByText('กรุณาตั้งชื่อเรื่องที่เอกสารยังขาด')).toBeTruthy();
    expect(screen.getByLabelText('ชื่อเรื่องที่เอกสารยังขาด').getAttribute('aria-invalid')).toBe('true');
  });
});

describe('GapDocumentReviewForm', () => {
  it('approves or asks for changes with the comment', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'อนุมัติแล้ว' });
    render(<GapDocumentReviewForm action={action} />);
    await user.click(screen.getByRole('button', { name: 'อนุมัติและเพิ่มเข้า Brand Brain' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'อนุมัติแล้ว');
    await user.type(screen.getByLabelText('ความเห็นถึงผู้ร่าง'), 'ใส่ค่าจอดรถ');
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    await vi.waitFor(() => {
      expect(seen).toHaveLength(2);
    });
    expect(seen.map((entry) => [entry['decision'], entry['comment']])).toEqual([
      ['approve', ''],
      ['request_changes', 'ใส่ค่าจอดรถ'],
    ]);
  });

  it('shows why a request for changes was refused', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { comment: 'กรุณาบอกว่าต้องแก้ไขอะไร' },
    });
    render(<GapDocumentReviewForm action={action} />);
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    expect(await screen.findByText('กรุณาบอกว่าต้องแก้ไขอะไร')).toBeTruthy();
  });
});
