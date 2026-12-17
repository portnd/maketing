// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../../server/actions/form-state';
import type { SearchState } from '../../server/actions/handlers';
import { ActionButton } from './action-button';
import { AddConnectionForm } from './add-connection-form';
import { AddDocumentForm } from './add-document-form';
import { AutoRefresh } from './auto-refresh';
import { CreateBrandForm } from './create-brand-form';
import { DecisionForm } from './decision-form';
import { EraseDocumentForm } from './erase-document-form';
import { FormNotice } from './form-notice';
import { SearchPanel } from './search-panel';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

afterEach(cleanup);

type Seen = Record<string, FormDataEntryValue>;

/** An action that records what it received and answers with the given state. */
function actionReturning<S>(state: S) {
  const seen: Seen[] = [];
  const action = vi.fn((_previous: S, form: FormData) => {
    seen.push(Object.fromEntries(form.entries()));
    return Promise.resolve(state);
  });
  return { action, seen };
}

describe('CreateBrandForm', () => {
  it('submits the name and clears the form after success', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning<FormState>({ status: 'success', message: 'สร้างแล้ว' });
    render(<CreateBrandForm action={action} />);
    await user.type(screen.getByLabelText('ชื่อแบรนด์'), 'Sound');
    await user.click(screen.getByRole('button', { name: 'สร้างแบรนด์' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'สร้างแล้ว');
    expect(seen).toEqual([{ name: 'Sound' }]);
    // The form clears in an effect after the success render; wait for it, as a user would.
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>('ชื่อแบรนด์').value).toBe('');
    });
  });

  it('marks the field invalid with its message', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning<FormState>({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { name: 'กรุณากรอกชื่อแบรนด์' },
    });
    render(<CreateBrandForm action={action} />);
    await user.click(screen.getByRole('button', { name: 'สร้างแบรนด์' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'กรุณาตรวจสอบข้อมูลที่กรอก');
    const input = screen.getByLabelText('ชื่อแบรนด์');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('กรุณากรอกชื่อแบรนด์')).toBeTruthy();
  });
});

describe('AddDocumentForm', () => {
  it('keeps a long document in the box when the submit fails', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning<FormState>({ status: 'error', message: 'ผิดพลาด' });
    render(<AddDocumentForm action={action} />);
    await user.selectOptions(screen.getByLabelText('ประเภทเอกสาร'), 'testimonial');
    await user.type(screen.getByLabelText('ชื่อเอกสาร'), 'รีวิว');
    await user.type(screen.getByLabelText('เนื้อหา'), 'ดีมาก');
    await user.click(screen.getByRole('button', { name: 'เพิ่มเอกสาร' }));
    await screen.findByRole('alert');
    expect(seen[0]).toEqual({ kind: 'testimonial', title: 'รีวิว', sourceUri: '', text: 'ดีมาก' });
    expect(screen.getByLabelText<HTMLTextAreaElement>('เนื้อหา').value).toBe('ดีมาก');
  });

  it('clears after success', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning<FormState>({ status: 'success', message: 'เพิ่มแล้ว' });
    render(<AddDocumentForm action={action} />);
    await user.type(screen.getByLabelText('ชื่อเอกสาร'), 'FAQ');
    await user.type(screen.getByLabelText('เนื้อหา'), 'x');
    await user.click(screen.getByRole('button', { name: 'เพิ่มเอกสาร' }));
    await screen.findByRole('status');
    // The form clears in an effect after the success render; wait for it, as a user would.
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>('ชื่อเอกสาร').value).toBe('');
    });
  });

  it('shows a message under each invalid field', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning<FormState>({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { title: 'กรุณากรอกชื่อเอกสาร', sourceUri: 'ลิงก์ไม่ถูกต้อง' },
    });
    render(<AddDocumentForm action={action} />);
    await user.click(screen.getByRole('button', { name: 'เพิ่มเอกสาร' }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('ชื่อเอกสาร').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('ลิงก์ต้นทาง (ถ้ามี)').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('เนื้อหา').getAttribute('aria-invalid')).toBe('false');
  });
});

describe('AddConnectionForm', () => {
  it('sends a token as a hidden field with the account, and clears both after success', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning<FormState>({ status: 'success', message: 'เชื่อมแล้ว' });
    render(
      <AddConnectionForm
        action={action}
        id="meta-ad-account"
        label="เลขบัญชีโฆษณา Meta"
        hint="เช่น act_1"
        submitLabel="เชื่อม Meta Ads"
        token={{ id: 'meta-access-token', label: 'Access token', hint: 'ads_read' }}
      />,
    );
    const token = screen.getByLabelText<HTMLInputElement>('Access token');
    expect(token.type).toBe('password');
    expect(token.autocomplete).toBe('off');
    await user.type(screen.getByLabelText('เลขบัญชีโฆษณา Meta'), 'act_1');
    await user.type(token, 'EAAB-token-0123456789');
    await user.click(screen.getByRole('button', { name: 'เชื่อม Meta Ads' }));
    await screen.findByRole('status');
    expect(seen).toEqual([{ property: 'act_1', accessToken: 'EAAB-token-0123456789' }]);
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>('Access token').value).toBe('');
    });
  });

  it('shows a token error on the token field', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning<FormState>({
      status: 'error',
      message: 'ตรวจสอบข้อมูล',
      fieldErrors: { accessToken: 'token ไม่ถูกรูปแบบ' },
    });
    render(
      <AddConnectionForm
        action={action}
        id="meta-ad-account"
        label="เลขบัญชีโฆษณา Meta"
        hint="เช่น act_1"
        submitLabel="เชื่อม Meta Ads"
        token={{ id: 'meta-access-token', label: 'Access token', hint: 'ads_read' }}
      />,
    );
    await user.type(screen.getByLabelText('เลขบัญชีโฆษณา Meta'), 'act_1');
    await user.click(screen.getByRole('button', { name: 'เชื่อม Meta Ads' }));
    expect(await screen.findByText('token ไม่ถูกรูปแบบ')).toBeTruthy();
    expect(screen.getByLabelText('Access token').getAttribute('aria-invalid')).toBe('true');
  });

  it('sends the property and clears after success', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning<FormState>({ status: 'success', message: 'เชื่อมแล้ว' });
    render(
      <AddConnectionForm
        action={action}
        id="search-console-property"
        label="Property ของ Search Console"
        hint="เช่น sc-domain:example.com"
        submitLabel="เชื่อม Search Console"
      />,
    );
    await user.type(screen.getByLabelText('Property ของ Search Console'), 'sc-domain:example.com');
    await user.click(screen.getByRole('button', { name: 'เชื่อม Search Console' }));
    await screen.findByRole('status');
    expect(seen).toEqual([{ property: 'sc-domain:example.com' }]);
    // The form clears in an effect after the success render; wait for it, as a user would.
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>('Property ของ Search Console').value).toBe('');
    });
  });

  it('marks an invalid property', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning<FormState>({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { property: 'ใช้รูปแบบ https://example.com/ หรือ sc-domain:example.com' },
    });
    render(
      <AddConnectionForm
        action={action}
        id="search-console-property"
        label="Property ของ Search Console"
        hint="เช่น sc-domain:example.com"
        submitLabel="เชื่อม Search Console"
      />,
    );
    await user.click(screen.getByRole('button', { name: 'เชื่อม Search Console' }));
    expect(
      await screen.findByText('ใช้รูปแบบ https://example.com/ หรือ sc-domain:example.com'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Property ของ Search Console').getAttribute('aria-invalid')).toBe(
      'true',
    );
  });
});

describe('EraseDocumentForm', () => {
  it('warns that erasing is permanent and sends the chosen reason', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning<FormState>({ status: 'success', message: 'ลบแล้ว' });
    render(<EraseDocumentForm action={action} documentId="d1" documentTitle="FAQ เก่า" />);
    await user.click(screen.getByText('ลบ'));
    expect(screen.getByText(/ลบ "FAQ เก่า" .*กู้คืนไม่ได้/)).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('เหตุผลในการลบ'), 'ingested_in_error');
    await user.click(screen.getByRole('button', { name: 'ยืนยันการลบถาวร' }));
    await screen.findByRole('status');
    expect(seen).toEqual([{ reason: 'ingested_in_error' }]);
  });

  it('shows a missing-reason error', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning<FormState>({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { reason: 'กรุณาเลือกเหตุผลในการลบ' },
    });
    render(<EraseDocumentForm action={action} documentId="d1" documentTitle="x" />);
    await user.click(screen.getByText('ลบ'));
    await user.click(screen.getByRole('button', { name: 'ยืนยันการลบถาวร' }));
    expect(await screen.findByText('กรุณาเลือกเหตุผลในการลบ')).toBeTruthy();
    expect(screen.getByLabelText('เหตุผลในการลบ').getAttribute('aria-invalid')).toBe('true');
  });
});

describe('DecisionForm', () => {
  it.each([
    ['อนุมัติ', 'approve'],
    ['ไม่อนุมัติ', 'reject'],
  ])('sends the decision of the clicked button (%s)', async (button, decision) => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning<FormState>({ status: 'success', message: 'บันทึกแล้ว' });
    render(<DecisionForm action={action} approvalId="a1" />);
    await user.type(screen.getByLabelText('หมายเหตุ (ถ้ามี)'), 'ok');
    await user.click(screen.getByRole('button', { name: button }));
    await screen.findByRole('status');
    expect(seen).toEqual([{ note: 'ok', decision }]);
  });

  it('shows a note error', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning<FormState>({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { note: 'หมายเหตุยาวเกินไป' },
    });
    render(<DecisionForm action={action} approvalId="a1" />);
    await user.click(screen.getByRole('button', { name: 'อนุมัติ' }));
    expect(await screen.findByText('หมายเหตุยาวเกินไป')).toBeTruthy();
  });
});

describe('SearchPanel', () => {
  const hit = {
    documentId: 'd1',
    documentTitle: 'ราคา',
    documentKind: 'faq' as const,
    content: 'คอร์สละ 1,500 บาท',
    score: 0.91,
  };

  it('lists the hits and keeps the query for refining', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning<SearchState>({
      status: 'results',
      query: 'ราคา',
      hits: [hit],
    });
    render(<SearchPanel action={action} />);
    await user.type(screen.getByLabelText('สิ่งที่ต้องการค้นหา'), 'ราคา');
    await user.click(screen.getByRole('button', { name: 'ค้นหา' }));
    const results = await screen.findByRole('list', { name: 'ผลการค้นหา' });
    expect(results.textContent).toContain('คอร์สละ 1,500 บาท');
    expect(results.textContent).toContain('คำถามที่พบบ่อย');
    expect(results.textContent).toContain('91%');
    expect(seen).toEqual([{ query: 'ราคา' }]);
    expect(screen.getByLabelText<HTMLInputElement>('สิ่งที่ต้องการค้นหา').value).toBe('ราคา');
  });

  it('says when nothing matched', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning<SearchState>({ status: 'results', query: 'ไม่มี', hits: [] });
    render(<SearchPanel action={action} />);
    await user.type(screen.getByLabelText('สิ่งที่ต้องการค้นหา'), 'ไม่มี');
    await user.click(screen.getByRole('button', { name: 'ค้นหา' }));
    expect(await screen.findByText('ไม่พบเนื้อหาที่เกี่ยวข้องกับ "ไม่มี"')).toBeTruthy();
  });

  it('shows a query error', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning<SearchState>({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { query: 'กรุณาพิมพ์สิ่งที่ต้องการค้นหา' },
    });
    render(<SearchPanel action={action} />);
    await user.click(screen.getByRole('button', { name: 'ค้นหา' }));
    expect(await screen.findByText('กรุณาพิมพ์สิ่งที่ต้องการค้นหา')).toBeTruthy();
  });
});

describe('ActionButton', () => {
  it('runs the action and shows its outcome', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning<FormState>({ status: 'success', message: 'อนุมัติแล้ว' });
    render(
      <ActionButton action={action} label="อนุมัติ" pendingLabel="กำลังอนุมัติ…" explanation="ตรวจก่อน" />,
    );
    expect(screen.getByText('ตรวจก่อน')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'อนุมัติ' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'อนุมัติแล้ว');
  });

  it('disables itself while the action runs', async () => {
    const user = userEvent.setup();
    let finish: (state: FormState) => void = () => undefined;
    const action = (): Promise<FormState> =>
      new Promise<FormState>((resolve) => {
        finish = resolve;
      });
    render(<ActionButton action={action} label="เริ่ม" pendingLabel="กำลังเริ่ม…" />);
    await user.click(screen.getByRole('button', { name: 'เริ่ม' }));
    const pending = await screen.findByRole('button', { name: 'กำลังเริ่ม…' });
    expect(pending).toHaveProperty('disabled', true);
    await act(async () => {
      finish({ status: 'idle' });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'เริ่ม' })).toHaveProperty('disabled', false);
    });
  });
});

describe('FormNotice', () => {
  it('renders nothing while idle', () => {
    const { container } = render(<FormNotice state={{ status: 'idle' }} />);
    expect(container.textContent).toBe('');
  });
});

describe('AutoRefresh', () => {
  it('refreshes the page on an interval and stops when unmounted', () => {
    vi.useFakeTimers();
    try {
      refresh.mockClear();
      const { unmount } = render(<AutoRefresh everyMs={1000} />);
      vi.advanceTimersByTime(3000);
      expect(refresh).toHaveBeenCalledTimes(3);
      unmount();
      vi.advanceTimersByTime(3000);
      expect(refresh).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks for nothing while the tab is hidden', () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      refresh.mockClear();
      render(<AutoRefresh everyMs={1000} />);
      vi.advanceTimersByTime(3000);
      expect(refresh).not.toHaveBeenCalled();
      hidden.mockReturnValue('visible');
      vi.advanceTimersByTime(1000);
      expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
      hidden.mockRestore();
      vi.useRealTimers();
    }
  });

  it('defaults to every five seconds', () => {
    vi.useFakeTimers();
    try {
      refresh.mockClear();
      render(<AutoRefresh />);
      vi.advanceTimersByTime(5000);
      expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
