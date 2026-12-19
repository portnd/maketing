// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueueNav } from './queue-nav';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

beforeEach(() => {
  push.mockClear();
});
afterEach(cleanup);

const back = { href: '/approvals', label: 'รออนุมัติ' };

describe('QueueNav', () => {
  it('leads back to the list and says which piece of how many this is', () => {
    render(<QueueNav back={back} queue={{ position: 1, total: 3, next: '/p2' }} />);
    expect(screen.getByRole('link', { name: 'รออนุมัติ' }).getAttribute('href')).toBe('/approvals');
    expect(screen.getByText('ชิ้นที่ 1 จาก 3')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ชิ้นถัดไป' }).getAttribute('href')).toBe('/p2');
    // Nothing before the first piece to go to.
    expect(screen.queryByRole('link', { name: 'ชิ้นก่อนหน้า' })).toBeNull();
  });

  it('shows no count for a piece on its own', () => {
    render(<QueueNav back={back} queue={{ position: 1, total: 1 }} />);
    expect(screen.queryByText(/ชิ้นที่/)).toBeNull();
  });

  it('moves between pieces with the arrow keys', () => {
    render(
      <QueueNav back={back} queue={{ position: 2, total: 3, previous: '/p1', next: '/p3' }} />,
    );
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(push.mock.calls).toEqual([['/p3'], ['/p1']]);
  });

  it('leaves the arrow keys to typing, sliders and shortcuts', () => {
    render(
      <>
        <QueueNav back={back} queue={{ position: 2, total: 3, previous: '/p1', next: '/p3' }} />
        <textarea aria-label="สิ่งที่อยากให้แก้" />
        <input type="range" aria-label="ตำแหน่งในคลิป" />
      </>,
    );
    fireEvent.keyDown(screen.getByLabelText('สิ่งที่อยากให้แก้'), { key: 'ArrowRight' });
    fireEvent.keyDown(screen.getByLabelText('ตำแหน่งในคลิป'), { key: 'ArrowLeft' });
    fireEvent.keyDown(window, { key: 'ArrowRight', metaKey: true });
    fireEvent.keyDown(window, { key: 'ArrowRight', shiftKey: true });
    expect(push).not.toHaveBeenCalled();
  });

  it('does nothing past the last piece', () => {
    render(<QueueNav back={back} queue={{ position: 3, total: 3, previous: '/p2' }} />);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(push).not.toHaveBeenCalled();
  });
});
