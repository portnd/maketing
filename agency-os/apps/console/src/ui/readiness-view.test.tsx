// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../server/actions/form-state';
import type { Readiness } from '../server/api/client';
import { RequirementStatusForm } from './forms/requirement-status-form';
import { ReadinessChecklist, ReadinessSummary } from './readiness-view';

afterEach(cleanup);

const READINESS: Readiness = {
  businessModel: 'quote_project',
  claimPacks: ['financial_return'],
  engineOrder: ['reporting', 'media'],
  score: 37,
  engines: [
    {
      engine: 'reporting',
      label: 'รายงานผล',
      ready: true,
      score: 100,
      openBlockers: [],
    },
    {
      engine: 'media',
      label: 'โฆษณา (Media)',
      ready: false,
      score: 20,
      openBlockers: ['media.approved_budget', 'media.meta_pixel_capi'],
    },
  ],
  requirements: [
    {
      key: 'reporting.ga4',
      engine: 'reporting',
      label: 'Google Analytics 4 (เชื่อมและดึงข้อมูลแล้ว)',
      howToObtain: 'ลูกค้าเพิ่ม service account เป็น Viewer',
      level: 'blocker',
      source: 'auto',
      status: 'verified',
      owner: 'client',
      note: 'เชื่อมแล้ว มีข้อมูลถึง 2026-11-28',
    },
    {
      key: 'media.approved_budget',
      engine: 'media',
      label: 'งบโฆษณาที่ลูกค้าอนุมัติ',
      howToObtain: 'ลูกค้ายืนยันงบรายเดือน',
      level: 'blocker',
      source: 'manual',
      status: 'requested',
      owner: 'client',
      note: 'ถามทาง LINE แล้ว',
      evidenceUrl: 'https://drive.example.com/budget',
      updatedAt: '2026-12-02T03:00:00.000Z',
    },
    {
      key: 'media.meta_pixel_capi',
      engine: 'media',
      label: 'Meta Pixel และ Conversions API ยิงถูกต้อง',
      howToObtain: 'เอเจนซี่ติดตั้งแล้วตรวจ',
      level: 'blocker',
      source: 'manual',
      status: 'missing',
      owner: 'agency',
    },
  ],
};

function actionReturning(state: FormState) {
  const seen: Record<string, FormDataEntryValue>[] = [];
  const action = vi.fn((_previous: FormState, form: FormData) => {
    seen.push(Object.fromEntries(form.entries()));
    return Promise.resolve(state);
  });
  return { action, seen };
}

describe('ReadinessSummary', () => {
  it('shows the score and which engines are ready', () => {
    render(<ReadinessSummary readiness={READINESS} />);
    expect(screen.getByLabelText('คะแนนความพร้อม').textContent).toBe('37/100');
    expect(screen.getByText('พร้อมเริ่มงาน 1 จาก 2 ส่วน')).toBeTruthy();
    const engines = within(screen.getByRole('list', { name: 'ความพร้อมแต่ละส่วน' }));
    expect(engines.getByText('1. รายงานผล').parentElement?.textContent).toContain('พร้อม');
    expect(engines.getByText('2. โฆษณา (Media)').parentElement?.textContent).toContain(
      'ขาดสิ่งจำเป็น 2 รายการ',
    );
  });

  it("names the brand's business model and numbers the engines in the playbook's order", () => {
    render(<ReadinessSummary readiness={READINESS} />);
    expect(
      screen.getByText('รูปแบบธุรกิจ: งานโปรเจกต์ที่ต้องสำรวจและเสนอราคา · เรียงตามลำดับที่แนะนำให้เตรียมระบบ'),
    ).toBeTruthy();
    cleanup();
    render(<ReadinessSummary readiness={{ ...READINESS, businessModel: null }} />);
    expect(screen.getByText(/ยังไม่ได้ระบุ \(ใช้ค่าเดิมแบบบริการเวลเนส\)/)).toBeTruthy();
  });
});

describe('ReadinessChecklist', () => {
  it('groups requirements by engine with their level, status, owner and evidence', () => {
    render(<ReadinessChecklist readiness={READINESS} actionFor={() => vi.fn()} />);
    const media = screen.getByRole('heading', { name: 'โฆษณา (Media)' }).closest('section');
    if (media === null) throw new Error('no media section');
    const section = within(media);
    expect(section.getByText('ยังเริ่มไม่ได้ · คะแนน 20/100')).toBeTruthy();
    expect(section.getAllByText('จำเป็น')).toHaveLength(2);
    // Badges are spans; the same words also appear as options in the status forms.
    expect(section.getByText('ขอแล้ว รอได้รับ', { selector: 'span' })).toBeTruthy();
    expect(section.getByText('ยังไม่มี', { selector: 'span' })).toBeTruthy();
    expect(section.getByText('ถามทาง LINE แล้ว', { selector: 'p' })).toBeTruthy();
    const evidence = section.getByRole('link', { name: 'ดูหลักฐาน' });
    expect(evidence.getAttribute('href')).toBe('https://drive.example.com/budget');
    expect(evidence.getAttribute('rel')).toBe('noopener noreferrer');
    expect(section.getByText(/ผู้รับผิดชอบ: เอเจนซี่/)).toBeTruthy();
  });

  it('offers a form for manual items only; automatic ones say the system checks them', () => {
    const actionFor = vi.fn(() => vi.fn());
    render(<ReadinessChecklist readiness={READINESS} actionFor={actionFor} />);
    expect(actionFor.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      'reporting.ga4',
      'media.approved_budget',
      'media.meta_pixel_capi',
    ]);
    expect(screen.getAllByText('อัปเดตสถานะ')).toHaveLength(2);
    expect(screen.getByText(/ระบบตรวจเอง/)).toBeTruthy();
    expect(screen.queryByRole('form', { name: /Google Analytics 4/ })).toBeNull();
  });

  it('is read-only without an action', () => {
    render(<ReadinessChecklist readiness={READINESS} />);
    expect(screen.queryByText('อัปเดตสถานะ')).toBeNull();
  });
});

describe('RequirementStatusForm', () => {
  const requirement = READINESS.requirements[1];
  if (requirement === undefined) throw new Error('fixture');

  it('starts from what is recorded and submits every field', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning({ status: 'success', message: 'บันทึกสถานะแล้ว' });
    render(<RequirementStatusForm action={action} requirement={requirement} />);
    const status = screen.getByLabelText<HTMLSelectElement>('สถานะ');
    expect(status.value).toBe('requested');
    expect(screen.getByLabelText<HTMLSelectElement>('ผู้รับผิดชอบ').value).toBe('client');
    expect(screen.getByLabelText<HTMLTextAreaElement>('หมายเหตุ (ถ้ามี)').value).toBe(
      'ถามทาง LINE แล้ว',
    );
    await user.selectOptions(status, 'verified');
    await user.click(screen.getByRole('button', { name: 'บันทึกสถานะ' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'บันทึกสถานะแล้ว');
    expect(seen).toEqual([
      {
        status: 'verified',
        owner: 'client',
        note: 'ถามทาง LINE แล้ว',
        evidenceUrl: 'https://drive.example.com/budget',
      },
    ]);
    // What was saved stays in the form; the page refresh shows the same values.
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLSelectElement>('สถานะ').value).toBe('verified');
    });
  });

  it('marks the evidence field when the action rejects it', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { evidenceUrl: 'สถานะ "ตรวจแล้ว" ต้องมีหมายเหตุหรือลิงก์หลักฐาน' },
    });
    const { note: _note, evidenceUrl: _evidence, ...bare } = requirement;
    render(<RequirementStatusForm action={action} requirement={bare} />);
    expect(screen.getByLabelText<HTMLInputElement>('ลิงก์หลักฐาน (ถ้ามี)').value).toBe('');
    await user.click(screen.getByRole('button', { name: 'บันทึกสถานะ' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'กรุณาตรวจสอบข้อมูลที่กรอก');
    expect(screen.getByLabelText('ลิงก์หลักฐาน (ถ้ามี)').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('สถานะ "ตรวจแล้ว" ต้องมีหมายเหตุหรือลิงก์หลักฐาน')).toBeTruthy();
  });
});
