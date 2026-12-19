// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../server/actions/form-state';
import type { Promotion } from '../server/api/client';
import { PromotionForm } from './forms/promotion-form';
import { promotionDates, promotionGroups, PromotionsView } from './promotions-view';

afterEach(cleanup);

function promotion(overrides: Partial<Promotion> = {}): Promotion {
  return {
    id: '01938f3e-0000-7000-8000-00000000000a',
    brandId: '01938f3e-0000-7000-8000-000000000002',
    name: 'บัตรของขวัญ',
    offer: 'บัตร 1,000 บาท',
    startsOn: '2026-12-06',
    active: true,
    origin: 'client',
    createdAt: '2026-12-06T03:00:00.000Z',
    updatedAt: '2026-12-06T03:00:00.000Z',
    state: 'running',
    ...overrides,
  } as Promotion;
}

describe('promotionDates', () => {
  it('says when an offer has no last day, and the span when it has one', () => {
    expect(promotionDates({ startsOn: '2026-12-06' })).toBe('เริ่ม 6 ธ.ค. 2569 · ยังไม่กำหนดวันจบ');
    expect(promotionDates({ startsOn: '2026-12-25', endsOn: '2027-01-15' })).toBe(
      '25 ธ.ค. 2569 – 15 ม.ค. 2570',
    );
  });
});

describe('promotionGroups', () => {
  it('puts what runs, what is coming and what is over (ended or off) apart', () => {
    const running = promotion({ id: 'a' });
    const coming = promotion({ id: 'b', state: 'upcoming' });
    const ended = promotion({ id: 'c', state: 'ended' });
    const off = promotion({ id: 'd', state: 'off', active: false });
    expect(promotionGroups([running, coming, ended, off])).toEqual({
      now: [running],
      coming: [coming],
      past: [ended, off],
    });
  });
});

describe('PromotionsView', () => {
  it('invites the first offer when there is none', () => {
    render(<PromotionsView promotions={[]} />);
    expect(screen.getByText('ยังไม่มีโปรโมชั่น เพิ่มโปรแรกของร้านได้เลย')).toBeTruthy();
  });

  it('says nothing runs now, so the team will not mention any offer', () => {
    render(<PromotionsView promotions={[promotion({ state: 'ended' })]} />);
    expect(screen.getByText('ตอนนี้ไม่มีโปรที่ใช้อยู่ ทีมงานจะไม่พูดถึงโปรในงานใหม่')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'หมดแล้ว หรือปิดแล้ว 1' })).toBeTruthy();
  });

  it('shows where a found offer came from, with its post opening apart', () => {
    render(
      <PromotionsView
        promotions={[
          promotion({
            origin: 'found',
            sourceUrl: 'https://www.facebook.com/facultynails/posts/1',
          }),
        ]}
      />,
    );
    expect(screen.getByText(/พบจากโพสต์เก่าของร้าน/)).toBeTruthy();
    const link = screen.getByRole('link', { name: 'ดูโพสต์' });
    expect(link.getAttribute('href')).toBe('https://www.facebook.com/facultynails/posts/1');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('offers no switch to a reader who may only look', () => {
    render(<PromotionsView promotions={[promotion()]} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers the switch that fits each offer to whoever may change them', () => {
    const switchFor = vi.fn(
      (_promotion: Promotion) => (_active: boolean) => () =>
        Promise.resolve<FormState>({ status: 'idle' }),
    );
    render(
      <PromotionsView
        promotions={[
          promotion({ id: 'on' }),
          promotion({ id: 'off', state: 'off', active: false }),
        ]}
        switchFor={switchFor}
      />,
    );
    const [now, past] = screen.getAllByRole('list').map((list) => within(list));
    expect(now?.getByRole('button', { name: 'ปิดโปรนี้' })).toBeTruthy();
    expect(past?.getByRole('button', { name: 'เปิดอีกครั้ง' })).toBeTruthy();
    expect(switchFor.mock.calls.map(([item]) => item.id)).toEqual(['on', 'off']);
  });
});

describe('PromotionForm', () => {
  it('opens on asking, sends the fields, and closes again once saved', async () => {
    const user = userEvent.setup();
    const action = vi.fn((_previous: FormState, form: FormData) =>
      Promise.resolve<FormState>({
        status: 'success',
        message: `บันทึก ${form.get('name') as string} แล้ว`,
      }),
    );
    render(<PromotionForm action={action} />);
    expect(screen.queryByRole('form')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'เพิ่มโปรโมชั่น' }));
    const name = screen.getByLabelText('ชื่อโปร');
    expect(document.activeElement).toBe(name);
    await user.type(name, 'ปีใหม่');
    await user.type(screen.getByLabelText('ลูกค้าได้อะไร ราคาเท่าไร'), 'ลด 10%');
    await user.click(screen.getByRole('button', { name: 'บันทึกโปร' }));
    const sent = action.mock.calls[0]?.[1];
    expect(sent?.get('name')).toBe('ปีใหม่');
    expect(sent?.get('offer')).toBe('ลด 10%');
    expect(sent?.get('startsOn')).toBe('');
    expect(await screen.findByText('บันทึก ปีใหม่ แล้ว')).toBeTruthy();
    expect(screen.queryByRole('form')).toBeNull();
  });

  it('stays open with the reason when the answer is a refusal', async () => {
    const user = userEvent.setup();
    const action = vi.fn(() =>
      Promise.resolve<FormState>({
        status: 'error',
        message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
        fieldErrors: { endsOn: 'วันสุดท้ายต้องไม่ก่อนวันเริ่ม' },
      }),
    );
    render(<PromotionForm action={action} />);
    await user.click(screen.getByRole('button', { name: 'เพิ่มโปรโมชั่น' }));
    await user.click(screen.getByRole('button', { name: 'บันทึกโปร' }));
    expect(await screen.findByText('วันสุดท้ายต้องไม่ก่อนวันเริ่ม')).toBeTruthy();
    expect(screen.getByRole('form', { name: 'เพิ่มโปรโมชั่น' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    expect(screen.queryByRole('form')).toBeNull();
  });
});
