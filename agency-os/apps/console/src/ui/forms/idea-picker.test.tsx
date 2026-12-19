// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IdeaGroup } from '../../server/api/content-production-client';
import type { FormState } from '../../server/actions/form-state';
import { IdeaPicker } from './idea-picker';

afterEach(cleanup);

const idea = (id: string, over: Partial<IdeaGroup['ideas'][number]> = {}) => ({
  id,
  audience: 'b2c' as const,
  title: `ไอเดีย ${id}`,
  hook: 'เล็บแบบไหนใส่สูทแล้วสวย',
  reason: 'โพสต์เล็บเรียบได้คนทักมากกว่า',
  brief: 'คลิปสั้นจากงานจริงสามชุด',
  sources: ['https://www.example.com/post'],
  ...over,
});
const GROUPS: readonly IdeaGroup[] = [
  { name: 'คนทำงาน', ideas: [idea('1'), idea('2'), idea('3', { itemId: 'i3' })] },
  { name: 'เจ้าสาว', ideas: [idea('4', { sources: [] })] },
];

function show(state: FormState = { status: 'success', message: 'ส่งแล้ว' }) {
  const action = vi
    .fn<(previous: FormState, form: FormData) => Promise<FormState>>()
    .mockResolvedValue(state);
  const { rerender } = render(<IdeaPicker groups={GROUPS} action={action} base="/content" />);
  return { action, rerender, user: userEvent.setup() };
}
const send = () => screen.getByRole<HTMLButtonElement>('button', { name: 'ให้ Claude ทำ' });

describe('IdeaPicker', () => {
  it('sends the ticked ideas of several groups at once, in a style, and asks for nothing else', async () => {
    const { action, user } = show();
    expect(send().disabled).toBe(true);
    expect(screen.queryByRole('textbox')).toBeNull();
    // The style is the only other choice, and it starts on the default.
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'สไตล์' }).value).toBe(
      'cutout-poster',
    );
    await user.click(screen.getByRole('checkbox', { name: 'ไอเดีย 2' }));
    await user.click(screen.getByRole('checkbox', { name: 'ไอเดีย 4' }));
    expect(screen.getByText('เลือกแล้ว 2 ชิ้น')).toBeTruthy();
    await user.click(send());
    expect(await screen.findByRole('status')).toBeTruthy();
    expect([...(action.mock.calls[0]?.[1].entries() ?? [])]).toEqual([
      ['ideaIds', '2'],
      ['ideaIds', '4'],
      ['style', 'cutout-poster'],
      ['basis', 'template'],
    ]);
  });

  it('starts from a template unless asked to make the pieces new, and says what happens then', async () => {
    const { action, user } = show();
    const group = screen.getByRole('radiogroup', { name: 'เริ่มจาก' });
    const template = screen.getByRole<HTMLInputElement>('radio', { name: 'แม่แบบ' });
    const fresh = screen.getByRole<HTMLInputElement>('radio', { name: 'สร้างใหม่ทั้งหมด' });
    expect(screen.getAllByRole('radio')).toEqual([template, fresh]);
    expect(template.checked).toBe(true);
    // The hint belongs to the template choice: no template that fits means a new piece.
    const hint = screen.getByText('ถ้าไม่มีแม่แบบที่เข้ากัน Claude จะสร้างใหม่');
    expect(group.getAttribute('aria-describedby')).toBe(hint.id);
    // Each choice is a pressable pill at least 44 px tall, with its words.
    for (const choice of [template, fresh]) {
      expect(choice.closest('label')?.className).toContain('min-h-11');
    }
    await user.click(screen.getByText('สร้างใหม่ทั้งหมด'));
    expect(fresh.checked).toBe(true);
    expect(screen.queryByText('ถ้าไม่มีแม่แบบที่เข้ากัน Claude จะสร้างใหม่')).toBeNull();
    expect(group.hasAttribute('aria-describedby')).toBe(false);
    await user.click(screen.getByRole('checkbox', { name: 'ไอเดีย 1' }));
    await user.click(send());
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(action.mock.calls[0]?.[1].get('basis')).toBe('new');
  });

  it('offers the nine styles that are ready, by their names, the default first', () => {
    show();
    const style = screen.getByRole<HTMLSelectElement>('combobox', { name: 'สไตล์' });
    expect([...style.options].map((option) => [option.value, option.text])).toEqual([
      ['cutout-poster', 'Cutout Poster (โปสเตอร์ตัดแปะ)'],
      ['doodle-room', 'Doodle Room (ห้องวาดมือ)'],
      ['cover-story', 'Cover Story (ปกนิตยสาร)'],
      ['swatch-deck', 'Swatch Deck (การ์ดเฉดสี)'],
      ['photo-pinboard', 'Photo Pinboard (บอร์ดรูปโพลารอยด์)'],
      ['grid-reveal', 'Grid Reveal (ตารางเปิดทีละช่อง)'],
      ['type-beat', 'Type Beat (ตัวหนังสือตามจังหวะ)'],
      ['chat-bubble', 'Chat Bubble (แชทกับร้าน)'],
      ['film-strip', 'Film Strip (แถบฟิล์ม)'],
    ]);
    // Nothing here is called a theme (the founder's words: style, brand kit, template).
    expect(screen.queryByText(/ธีม|theme/i)).toBeNull();
    // A pressable control at least 44 px tall, named by its words.
    expect(style.className).toContain('min-h-11');
    expect(style.className).toContain('cursor-pointer');
  });

  it('sends the style picked', async () => {
    const { action, user } = show();
    await user.selectOptions(screen.getByRole('combobox', { name: 'สไตล์' }), 'Film Strip (แถบฟิล์ม)');
    await user.click(screen.getByRole('checkbox', { name: 'ไอเดีย 1' }));
    await user.click(send());
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(action.mock.calls[0]?.[1].get('style')).toBe('film-strip');
  });

  it('ticks and clears a whole customer group', async () => {
    const { user } = show();
    await user.click(screen.getByRole('button', { name: 'เลือกทั้งกลุ่ม' }));
    expect(screen.getByText('เลือกแล้ว 2 ชิ้น')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'ไม่เลือกกลุ่มนี้' }));
    expect(send().disabled).toBe(true);
  });

  it('links to a piece that was ordered instead of offering it again', () => {
    show();
    expect(screen.queryByRole('checkbox', { name: 'ไอเดีย 3' })).toBeNull();
    const link = screen.getByRole('link', { name: 'สั่งแล้ว ดูชิ้นนี้' });
    expect(link.getAttribute('href')).toBe('/content/i3');
    expect(screen.getAllByRole('link', { name: 'example.com' })).toHaveLength(3);
    // Every link and button here looks pressable: bordered, 44 px, never underlined text.
    for (const control of [...screen.getAllByRole('link'), ...screen.getAllByRole('button')]) {
      expect(control.className).not.toContain('underline');
      expect(control.className).toContain('min-h-11');
    }
  });

  it('forgets a tick when the idea was ordered meanwhile', async () => {
    const { action, rerender, user } = show();
    await user.click(screen.getByRole('checkbox', { name: 'ไอเดีย 4' }));
    const groups = [{ name: 'เจ้าสาว', ideas: [idea('4', { itemId: 'i4' })] }];
    rerender(<IdeaPicker groups={groups} action={action} base="/content" />);
    expect(send().disabled).toBe(true);
  });

  it('keeps the ticks when the order was refused', async () => {
    const { user } = show({ status: 'error', message: 'ลองใหม่' });
    await user.click(screen.getByRole('checkbox', { name: 'ไอเดีย 1' }));
    await user.click(send());
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('เลือกแล้ว 1 ชิ้น')).toBeTruthy();
  });
});
