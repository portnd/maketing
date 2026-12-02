// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../server/actions/form-state';
import type { Anomaly } from '../server/api/client';
import { AnomalyList } from './anomaly-list';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

const OPEN: Anomaly = {
  id: '01938f3e-0000-7000-8000-0000000000e1',
  brandId: '01938f3e-0000-7000-8000-0000000000b1',
  metric: 'meta_spend',
  date: '2026-11-30',
  value: 0,
  expected: 50000,
  deviationPct: -100,
  zScore: -20,
  baselineSize: 8,
  direction: 'down',
  severity: 'critical',
  currency: 'THB',
  status: 'open',
  detectedAt: '2026-12-01T02:00:00.000Z',
};

const ACKNOWLEDGED: Anomaly = {
  id: '01938f3e-0000-7000-8000-0000000000e2',
  brandId: OPEN.brandId,
  metric: 'meta_leads',
  date: '2026-11-29',
  value: 30,
  expected: 0,
  baselineSize: 8,
  direction: 'up',
  severity: 'info',
  status: 'acknowledged',
  acknowledgedBy: '01938f3e-0000-7000-8000-0000000000a1',
  acknowledgedAt: '2026-12-01T03:00:00.000Z',
  detectedAt: '2026-12-01T02:00:00.000Z',
};

describe('AnomalyList', () => {
  it('explains each anomaly in Thai with the day, the usual value and the severity', () => {
    render(<AnomalyList anomalies={[OPEN, ACKNOWLEDGED]} />);
    const spend = screen.getByRole('listitem', { name: 'ค่าโฆษณา Meta' });
    expect(within(spend).getByText('ด่วน')).toBeTruthy();
    expect(spend.textContent).toContain('30 พ.ย. 2569');
    expect(spend.textContent).toContain(
      'ต่ำกว่าปกติ -100%: วันนั้น 0.00 THB ปกติราว 500.00 THB (ค่ากลางของวันเดียวกันใน 8 สัปดาห์ก่อน)',
    );
    const leads = screen.getByRole('listitem', { name: 'ลีดจาก Meta' });
    expect(leads.textContent).toContain('สูงกว่าปกติ: วันนั้น 30 ปกติราว 0');
    expect(within(leads).getByText('รับทราบแล้ว')).toBeTruthy();
    expect(leads.textContent).toContain('รับทราบเมื่อ');
  });

  it('offers no button without an acknowledge action', () => {
    render(<AnomalyList anomalies={[OPEN]} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('acknowledges an open anomaly with its own action, never an acknowledged one', async () => {
    const user = userEvent.setup();
    // The test settles the action itself, inside act(), so React has committed the outcome before
    // the assertion: no polling window that a slow CI runner can outlast.
    let settle: (state: FormState) => void = () => undefined;
    const action = vi.fn(
      () =>
        new Promise<FormState>((resolve) => {
          settle = resolve;
        }),
    );
    const acknowledge = vi.fn(() => action);
    render(<AnomalyList anomalies={[OPEN, ACKNOWLEDGED]} acknowledge={acknowledge} />);
    expect(acknowledge).toHaveBeenCalledTimes(1);
    expect(acknowledge).toHaveBeenCalledWith(OPEN.id);
    await user.click(screen.getByRole('button', { name: 'รับทราบ' }));
    expect(action).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'กำลังบันทึก…' })).toHaveProperty('disabled', true);
    await act(async () => {
      settle({ status: 'success', message: 'รับทราบแล้ว' });
      await Promise.resolve();
    });
    expect(screen.getByRole('status')).toHaveProperty('textContent', 'รับทราบแล้ว');
    expect(screen.getByRole('button', { name: 'รับทราบ' })).toHaveProperty('disabled', false);
  });
});
