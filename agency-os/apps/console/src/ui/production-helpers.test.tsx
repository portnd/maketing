// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDLE, type FormState } from '../server/actions/form-state';
import type { ProductionHelper } from '../server/api/content-production-client';
import { HelperList } from './production-helpers';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const helper = (over: Partial<ProductionHelper> = {}): ProductionHelper => ({
  id: 'h1',
  name: 'Mac ที่ออฟฟิศ',
  createdAt: '2026-12-19T02:00:00.000Z',
  lastSeenAt: '2026-12-19T03:00:00.000Z',
  online: true,
  ...over,
});
const neverSeen = (): ProductionHelper => {
  const { lastSeenAt: _never, ...rest } = helper({ id: 'h2', name: 'Mac บ้าน', online: false });
  return rest;
};
const disconnect = vi.fn(() => (): Promise<FormState> => Promise.resolve(IDLE));

describe('HelperList', () => {
  it('says when no computer is connected', () => {
    render(<HelperList helpers={[]} disconnect={disconnect} />);
    expect(screen.getByText('ยังไม่ได้เชื่อมเครื่องไหน')).toBeTruthy();
  });

  it('shows each computer, whether it is on, when it last asked, and a real button', () => {
    render(<HelperList helpers={[helper(), neverSeen()]} disconnect={disconnect} />);
    const [on, off] = within(screen.getByRole('list', { name: 'เครื่องที่เชื่อมไว้' })).getAllByRole(
      'listitem',
    );
    expect(on?.textContent).toContain('Mac ที่ออฟฟิศ');
    expect(on?.textContent).toContain('เปิดอยู่');
    expect(on?.textContent).toContain('ต่อเข้ามาล่าสุด 19 ธ.ค.');
    expect(off?.textContent).toContain('ปิดอยู่');
    expect(off?.textContent).toContain('ยังไม่เคยต่อเข้ามา');
    expect(screen.getAllByRole('button', { name: 'เลิกเชื่อม' })).toHaveLength(2);
    expect(disconnect.mock.calls).toEqual([['h1'], ['h2']]);
  });
});
