// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { imageFile } from '../../test/content-media-fixtures';
import { CaptionDiff, filesChange, pairNote, WhatChanged, type AskedRound } from './what-changed';

afterEach(cleanup);

const a = { ...imageFile(), id: 'a' };
const b = { ...imageFile(), id: 'b' };
const c = { ...imageFile(), id: 'c' };

describe('filesChange', () => {
  it('says in a few words how the files moved', () => {
    expect(filesChange([a, b], [a, b])).toBe('ไฟล์เหมือนเดิม');
    expect(filesChange([a, b], [b, a])).toBe('สลับลำดับไฟล์');
    expect(filesChange([a, b], [a, c])).toBe('ไฟล์ใหม่ 1 จาก 2');
    expect(filesChange([a, b], [a])).toBe('ไฟล์น้อยลง');
  });
});

describe('pairNote', () => {
  it('says what this round did at each place of the set', () => {
    expect(pairNote([a, b], [a, b], 0)).toEqual({ changed: false, note: 'ไฟล์นี้เหมือนรอบก่อน' });
    expect(pairNote([a, b], [b, a], 0)).toEqual({
      changed: true,
      note: 'รอบนี้ย้ายไฟล์ที่ 2 มาไว้ตรงนี้',
    });
    expect(pairNote([a, b], [a, c], 1).note).toBe('รอบนี้เปลี่ยนเป็นไฟล์ใหม่');
    expect(pairNote([a], [a, c], 1).note).toBe('รอบนี้เพิ่มไฟล์นี้');
    expect(pairNote([a, b], [a], 1).note).toBe('รอบนี้เอาไฟล์นี้ออก');
  });
});

describe('CaptionDiff', () => {
  it('strikes what was taken out and marks what was put in, for screen readers too', () => {
    render(<CaptionDiff before="เจล 790 บาท" after="เจล 750 บาท" />);
    expect(document.querySelector('del')?.textContent).toBe('ลบ 790');
    expect(document.querySelector('ins')?.textContent).toBe('เพิ่ม 750');
  });

  it('says the caption is the same', () => {
    render(<CaptionDiff before="เหมือนเดิม" after="เหมือนเดิม" />);
    expect(screen.getByText('แคปชันเหมือนเดิม')).toBeTruthy();
  });
});

describe('WhatChanged', () => {
  const asked: AskedRound = {
    comment: 'ภาพฟีดที่ 1 มุมบนขวา: ตัดโลโก้ออก',
    decidedAt: '2026-12-19T08:15:00.000Z',
    shown: { body: 'เจล 790 บาท', hashtags: [], files: [a, b] },
  };

  it('quotes what the client asked, and compares with the last round on request', async () => {
    const user = userEvent.setup();
    render(<WhatChanged asked={asked} caption="เจล 750 บาท" files={[a, c]} folder="/m" />);
    expect(screen.getByRole('heading', { name: 'รอบนี้แก้ตามที่คุณขอ' })).toBeTruthy();
    expect(screen.getByText('ภาพฟีดที่ 1 มุมบนขวา: ตัดโลโก้ออก')).toBeTruthy();
    expect(screen.getByText(/แคปชันเปลี่ยน · ไฟล์ใหม่ 1 จาก 2/)).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'รอบก่อน' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'เทียบกับรอบก่อน' }));
    expect(screen.getByRole('button', { name: 'ซ่อนรอบก่อน' }).getAttribute('aria-expanded')).toBe(
      'true',
    );
    // Opens large on the first file that changed, in the last round.
    expect(screen.getByRole('img', { name: 'รอบก่อน ไฟล์ที่ 2' }).getAttribute('src')).toBe('/m/b');
    expect(screen.getByText('รอบนี้เปลี่ยนเป็นไฟล์ใหม่')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'ไฟล์ที่ 2 (เปลี่ยน)' }).getAttribute('aria-current'),
    ).toBe('true');
    // A tap on the picture flips to this round; the buttons say which round is on screen.
    await user.click(screen.getByRole('button', { name: /รอบก่อน ไฟล์ที่ 2 · แตะเพื่อสลับรอบ/ }));
    expect(screen.getByRole('img', { name: 'รอบนี้ ไฟล์ที่ 2' }).getAttribute('src')).toBe('/m/c');
    expect(screen.getByRole('button', { name: 'รอบนี้' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'ไฟล์ที่ 1' }));
    expect(screen.getByText('ไฟล์นี้เหมือนรอบก่อน')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'รอบก่อน' }));
    expect(screen.getByRole('img', { name: 'รอบก่อน ไฟล์ที่ 1' }).getAttribute('src')).toBe('/m/a');
    expect(document.querySelector('ins')?.textContent).toBe('เพิ่ม 750');
  });

  it('says a round has no file at a place of the set', async () => {
    const user = userEvent.setup();
    const one = { ...asked, shown: { body: 'เจล', hashtags: [], files: [a] } };
    render(<WhatChanged asked={one} caption="เจล" files={[a, c]} folder="/m" />);
    await user.click(screen.getByRole('button', { name: 'เทียบกับรอบก่อน' }));
    expect(screen.getByText('รอบก่อนไม่มีไฟล์นี้')).toBeTruthy();
    expect(screen.getByText('รอบนี้เพิ่มไฟล์นี้')).toBeTruthy();
  });

  it('shows only the request when the last round kept nothing to compare', () => {
    const { shown: _shown, ...older } = asked;
    render(<WhatChanged asked={older} caption="เจล 750 บาท" files={[a]} folder="/m" />);
    expect(screen.getByText('ภาพฟีดที่ 1 มุมบนขวา: ตัดโลโก้ออก')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'เทียบกับรอบก่อน' })).toBeNull();
  });
});
