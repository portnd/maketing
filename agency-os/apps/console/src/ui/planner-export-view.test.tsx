// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PlannerExport, PlannerExportDetail } from '../server/api/insight-client';
import { PLANNER_EXPORT_TONE, plannerExportStatusLabel } from './insight-labels';
import { PLANNER_APPROVAL_NOTE, PlannerExportList, PlannerRowsTable } from './planner-export-view';

afterEach(cleanup);

const B = '01938f3e-0000-7000-8000-000000000002';
const PENDING = '01938f3e-0000-7000-8000-0000000000f1';
const APPROVED = '01938f3e-0000-7000-8000-0000000000f2';
const REJECTED = '01938f3e-0000-7000-8000-0000000000f3';

function plannerExport(overrides: Partial<PlannerExport> = {}): PlannerExport {
  return {
    id: PENDING,
    brandId: B,
    label: 'Planner TH ธ.ค.',
    exportedOn: '2026-12-01',
    periodFrom: '2025-12-01',
    periodTo: '2026-11-30',
    locations: 'Thailand',
    language: 'Thai',
    rowCount: 2,
    status: 'pending_approval',
    requestedBy: { type: 'user', id: 'u1' },
    createdAt: '2026-12-02T03:00:00.000Z',
    updatedAt: '2026-12-02T03:00:00.000Z',
    ...overrides,
  };
}

function detail(overrides: Partial<PlannerExport> = {}): PlannerExportDetail {
  return {
    ...plannerExport(overrides),
    rows: [
      { query: 'ซาวด์บาธ', shown: '1K  –  10K', min: 1000, max: 10000 },
      { query: '<b>sound bath</b>', shown: '1 พัน – 1 หมื่น', min: 1000, max: 10000 },
    ],
  };
}

describe('planner export labels', () => {
  it('names every status in Thai with a tone, unknown values as-is', () => {
    expect(plannerExportStatusLabel('pending_approval')).toBe('รออนุมัติ');
    expect(plannerExportStatusLabel('approved')).toBe('อนุมัติแล้ว');
    expect(plannerExportStatusLabel('rejected')).toBe('ไม่อนุมัติ');
    expect(plannerExportStatusLabel('archived')).toBe('archived');
    expect(PLANNER_EXPORT_TONE.approved).toBe('success');
  });
});

describe('PlannerRowsTable', () => {
  it('shows every row with the text exactly as stored, markup as text, and the parsed range', () => {
    render(<PlannerRowsTable detail={detail()} />);
    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(3);
    const first = rows[1];
    if (first === undefined) throw new Error('row');
    // Double spaces survive: the cell's text is the stored string, not a normalised one.
    expect(within(first).getByText('1K  –  10K', { normalizer: (text) => text })).toBeTruthy();
    expect(within(first).getByText('(1,000–10,000)')).toBeTruthy();
    expect(screen.getByText('<b>sound bath</b>')).toBeTruthy();
    expect(screen.getByText('1 พัน – 1 หมื่น')).toBeTruthy();
  });
});

describe('PlannerExportList', () => {
  it('explains an empty list', () => {
    render(<PlannerExportList exports={[]} details={new Map()} />);
    expect(screen.getByText(/ยังไม่มีไฟล์จาก Keyword Planner/)).toBeTruthy();
  });

  it('shows a pending export with its rows, facts and decision form, anchored by id', () => {
    render(
      <PlannerExportList
        exports={[plannerExport()]}
        details={new Map([[PENDING, detail()]])}
        decide={(item) => <button type="button">ตัดสิน {item.label}</button>}
      />,
    );
    expect(screen.getByText(PLANNER_APPROVAL_NOTE)).toBeTruthy();
    const item = document.getElementById(`planner-export-${PENDING}`);
    if (item === null) throw new Error('anchor');
    const scope = within(item);
    expect(scope.getByText('รออนุมัติ')).toBeTruthy();
    expect(scope.getByRole('heading', { name: 'Planner TH ธ.ค.' })).toBeTruthy();
    expect(
      scope.getByText(
        'ส่งออกเมื่อ 1 ธ.ค. 2569 · ค่าเฉลี่ยช่วง 1 ธ.ค. 2568 – 30 พ.ย. 2569 · พื้นที่ Thailand · ภาษา Thai · 2 คำ',
      ),
    ).toBeTruthy();
    expect(scope.getByText(/^เสนอโดยผู้ใช้ เมื่อ/)).toBeTruthy();
    expect(scope.getByText('ซาวด์บาธ')).toBeTruthy();
    expect(scope.getByRole('button', { name: 'ตัดสิน Planner TH ธ.ค.' })).toBeTruthy();
  });

  it('refuses to offer a decision on a pending export whose rows did not load', () => {
    render(
      <PlannerExportList
        exports={[plannerExport()]}
        details={new Map()}
        decide={() => <button type="button">ตัดสิน</button>}
      />,
    );
    expect(screen.getByText(/โหลดรายการคำค้นของไฟล์นี้ไม่ได้/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('groups approved and rejected exports without rows or a form', () => {
    render(
      <PlannerExportList
        exports={[
          plannerExport({
            id: APPROVED,
            label: 'อนุมัติ',
            status: 'approved',
            evidenceId: '01938f3e-0000-7000-8000-0000000000e9',
            decidedBy: '01938f3e-0000-7000-8000-0000000000c9',
            decidedAt: '2026-12-02T05:00:00.000Z',
            requestedBy: { type: 'agent', id: 'claude' },
          }),
          plannerExport({ id: REJECTED, label: 'ไม่ผ่าน', status: 'rejected' }),
        ]}
        details={new Map([[APPROVED, detail()]])}
        decide={() => <button type="button">ตัดสิน</button>}
      />,
    );
    expect(screen.getByRole('heading', { name: 'อนุมัติแล้ว' })).toBeTruthy();
    expect(screen.getByText(/เสนอโดยAI เมื่อ .* · ตัดสินเมื่อ/)).toBeTruthy();
    expect(screen.getByText('ไม่อนุมัติ (1)')).toBeTruthy();
    expect(document.getElementById(`planner-export-${REJECTED}`)).not.toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('ซาวด์บาธ')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'รออนุมัติ' })).toBeNull();
  });
});
