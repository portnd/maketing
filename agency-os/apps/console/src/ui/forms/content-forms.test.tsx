// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../../server/actions/form-state';
import {
  ContentEditorForm,
  ContentMetricsForm,
  ContentPublishForm,
  ContentReviewForm,
  ContentScheduleForm,
} from './content-forms';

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

const SAVED = {
  format: 'reel_script' as const,
  channel: 'tiktok' as const,
  audience: 'b2b' as const,
  language: 'en' as const,
  title: 'Team sound bath',
  body: 'Hook: ...',
  hashtags: ['soundbath', 'wellbeing'],
  mediaNotes: 'คลิป session',
  mediaLinks: ['https://drive.example.com/a'],
  plannedAt: '2026-12-06T12:00:00.000Z',
};

describe('ContentEditorForm: the creator brief', () => {
  it('fills the brief from the saved item and posts it', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'บันทึกแล้ว' });
    render(
      <ContentEditorForm
        action={action}
        item={{
          ...SAVED,
          goal: 'b2b_quote',
          hook: 'HR ต้องรู้',
          hookType: 'how_to',
          trendSignalIds: ['01938f3e-0000-7000-8000-0000000000f1'],
          variantGroup: 'g1',
          variantLabel: 'a',
        }}
        submitLabel="บันทึกการแก้ไข"
      />,
    );
    expect(screen.getByLabelText<HTMLSelectElement>('เป้าหมายลีด').value).toBe('b2b_quote');
    await user.selectOptions(screen.getByLabelText('ประเภทฮุก'), 'question');
    await user.click(screen.getByRole('button', { name: 'บันทึกการแก้ไข' }));
    await screen.findByRole('status');
    expect(seen[0]).toMatchObject({
      goal: 'b2b_quote',
      hook: 'HR ต้องรู้',
      hookType: 'question',
      trendSignalIds: '01938f3e-0000-7000-8000-0000000000f1',
      variantGroup: 'g1',
      variantLabel: 'a',
    });
  });

  it('offers no goal by default on a new item', () => {
    const { action } = actionReturning({ status: 'idle' });
    render(<ContentEditorForm action={action} submitLabel="บันทึก" />);
    expect(screen.getByLabelText<HTMLSelectElement>('เป้าหมายลีด').value).toBe('');
    expect(screen.getAllByRole('option', { name: '— ไม่ระบุ —' })).toHaveLength(2);
  });
});

describe('ContentEditorForm', () => {
  it('starts a new item with sensible choices and clears after saving', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'บันทึกไอเดียแล้ว' });
    render(<ContentEditorForm action={action} submitLabel="บันทึก" />);
    await user.type(screen.getByLabelText('หัวข้อ'), 'ไอเดียใหม่');
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'บันทึกไอเดียแล้ว');
    expect(seen[0]).toMatchObject({
      format: 'caption',
      channel: 'instagram',
      audience: 'b2c',
      language: 'th',
      title: 'ไอเดียใหม่',
      body: '',
      plannedAt: '',
    });
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>('หัวข้อ').value).toBe('');
    });
    expect(screen.getByText(/เว้นว่างไว้เพื่อบันทึกเป็นไอเดีย/)).toBeTruthy();
  });

  it('fills an edit with what is saved, in Bangkok time, and keeps it after an error', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { body: 'เนื้อหายาวเกินกำหนดของรูปแบบนี้' },
    });
    render(<ContentEditorForm action={action} item={SAVED} submitLabel="บันทึกการแก้ไข" />);
    expect(screen.getByLabelText<HTMLInputElement>('แฮชแท็ก').value).toBe('#soundbath #wellbeing');
    expect(screen.getByLabelText<HTMLInputElement>('วันเวลาที่วางแผนเผยแพร่ (เวลาไทย)').value).toBe(
      '2026-12-06T19:00',
    );
    await user.click(screen.getByRole('button', { name: 'บันทึกการแก้ไข' }));
    await screen.findByRole('alert');
    expect(seen[0]).toMatchObject({
      format: 'reel_script',
      channel: 'tiktok',
      mediaLinks: 'https://drive.example.com/a',
    });
    expect(screen.getByLabelText('เนื้อหา (Markdown)').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText<HTMLTextAreaElement>('เนื้อหา (Markdown)').value).toBe('Hook: ...');
  });
});

describe('ContentReviewForm', () => {
  it('sends the decision of the button pressed with the comment', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'ส่งกลับให้แก้ไขแล้ว' });
    render(<ContentReviewForm action={action} />);
    await user.type(screen.getByLabelText('ความเห็นถึงผู้เขียน'), 'ตัดคำว่ารักษา');
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    await screen.findByRole('status');
    expect(seen).toEqual([{ comment: 'ตัดคำว่ารักษา', decision: 'request_changes' }]);
  });

  it('shows the comment error on its field', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { comment: 'กรุณาบอกว่าต้องแก้ไขอะไร' },
    });
    render(<ContentReviewForm action={action} />);
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    expect(await screen.findByText('กรุณาบอกว่าต้องแก้ไขอะไร')).toBeTruthy();
  });
});

describe('scheduling, publication and results', () => {
  it('schedules from the saved plan', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'ตั้งเวลาเผยแพร่แล้ว' });
    render(<ContentScheduleForm action={action} plannedAt="2026-12-06T12:00:00.000Z" />);
    await user.click(screen.getByRole('button', { name: 'ตั้งเวลา' }));
    await screen.findByRole('status');
    expect(seen).toEqual([{ plannedAt: '2026-12-06T19:00' }]);
  });

  it('marks published with the live link', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'บันทึกว่าเผยแพร่แล้ว' });
    render(<ContentPublishForm action={action} />);
    await user.type(screen.getByLabelText('ลิงก์โพสต์ที่เผยแพร่แล้ว'), 'https://instagram.com/p/1');
    await user.click(screen.getByRole('button', { name: 'บันทึกว่าเผยแพร่แล้ว' }));
    await screen.findByRole('status');
    expect(seen).toEqual([{ liveUrl: 'https://instagram.com/p/1', publishedAt: '' }]);
  });

  it('records results, starting from what is recorded', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'บันทึกผลลัพธ์แล้ว' });
    render(
      <ContentMetricsForm
        action={action}
        metrics={{ reach: 1200, engagements: 80, linkClicks: 9, bookings: 1 }}
      />,
    );
    await user.clear(screen.getByLabelText('การจองที่มาจากโพสต์นี้'));
    await user.type(screen.getByLabelText('การจองที่มาจากโพสต์นี้'), '2');
    await user.click(screen.getByRole('button', { name: 'บันทึกผลลัพธ์' }));
    await screen.findByRole('status');
    expect(seen).toEqual([{ reach: '1200', engagements: '80', linkClicks: '9', bookings: '2' }]);
    cleanup();
    render(<ContentMetricsForm action={action} metrics={undefined} />);
    expect(screen.getByLabelText<HTMLInputElement>('การเข้าถึง (reach)').value).toBe('');
  });
});
