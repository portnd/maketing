// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../server/actions/form-state';
import type { ContentMediaFile } from '../server/api/content-media-client';
import { clientAbout, clientChannelLabel, clientFormatLabel } from './content-labels';
import { PortalReviewForm } from './forms/portal-review-form';
import {
  clipMoment,
  pinnedComment,
  PieceSpot,
  placeWords,
  spotOf,
  useSpot,
  withPlace,
} from './piece-spot';
import { SetViewer } from './set-viewer';

afterEach(cleanup);

describe('where the reader is looking', () => {
  it('writes a clip moment as a player does', () => {
    expect(clipMoment(0)).toBe('0:00');
    expect(clipMoment(5.9)).toBe('0:05');
    expect(clipMoment(80)).toBe('1:20');
    expect(clipMoment(-3)).toBe('0:00');
  });

  it('names a picture of a set, a clip and its moment, and nothing for a lone picture', () => {
    const image = { kind: 'image' };
    const video = { kind: 'video' };
    expect(spotOf('ภาพฟีดที่ 3', image, 5, undefined)).toBe('ภาพฟีดที่ 3');
    expect(spotOf('ภาพฟีดที่ 1', image, 1, undefined)).toBeUndefined();
    expect(spotOf('คลิปที่ 1', video, 1, undefined)).toBe('คลิป');
    expect(spotOf('คลิปที่ 1', video, 1, 5)).toBe('คลิป ตอน 0:05');
    expect(spotOf('คลิปที่ 1', video, 6, 12)).toBe('คลิปที่ 1 ตอน 0:12');
  });

  it('names a place on a picture by thirds', () => {
    expect(placeWords(0.9, 0.1)).toBe('มุมบนขวา');
    expect(placeWords(0.1, 0.95)).toBe('มุมล่างซ้าย');
    expect(placeWords(0.5, 0.5)).toBe('ตรงกลาง');
    expect(placeWords(0.5, 0.05)).toBe('ด้านบน');
    expect(placeWords(0.02, 0.5)).toBe('ด้านซ้าย');
    expect(placeWords(1, 1)).toBe('มุมล่างขวา');
    expect(withPlace('ภาพฟีดที่ 2', 'มุมบนขวา')).toBe('ภาพฟีดที่ 2 มุมบนขวา');
    expect(withPlace(undefined, 'ตรงกลาง')).toBe('ภาพ ตรงกลาง');
    expect(withPlace('คลิป ตอน 0:05', undefined)).toBe('คลิป ตอน 0:05');
  });

  it('turns notes into one comment, a line each, led by their place', () => {
    expect(
      pinnedComment([
        { spot: 'ภาพฟีดที่ 3', text: ' เปลี่ยนเป็นรูปหน้าร้าน ' },
        { spot: undefined, text: 'แคปชันสั้นลงหน่อย' },
        { spot: 'คลิป ตอน 0:05', text: '   ' },
      ]),
    ).toBe('ภาพฟีดที่ 3: เปลี่ยนเป็นรูปหน้าร้าน\nแคปชันสั้นลงหน่อย');
    expect(pinnedComment([])).toBe('');
  });
});

describe('client words for a piece', () => {
  it('says what it is and where it goes without the team terms', () => {
    expect(clientFormatLabel('reel_script')).toBe('คลิป');
    expect(clientFormatLabel('carousel')).toBe('ภาพชุด');
    expect(clientChannelLabel('google_business')).toBe('Google Maps');
    expect(clientChannelLabel('instagram')).toBe('Instagram');
    expect(clientAbout({ format: 'reel_script', channel: 'instagram' })).toBe('คลิป · Instagram');
    expect(
      clientAbout({ format: 'carousel', channel: 'facebook', plannedAt: '2026-12-24T11:00:00Z' }),
    ).toMatch(/^ภาพชุด · Facebook · ลง .*2569/);
  });
});

const file = (id: string, kind: 'image' | 'video', use: 'feed' | 'clip'): ContentMediaFile =>
  ({
    id,
    kind,
    use,
    width: 1080,
    height: kind === 'video' ? 1920 : 1350,
    mimeType: kind === 'video' ? 'video/mp4' : 'image/jpeg',
    origin: 'design',
    ...(kind === 'video' && { durationMs: 9000 }),
  }) as unknown as ContentMediaFile;

function Spot(): string {
  return useSpot() ?? 'none';
}

describe('SetViewer tells the page where the reader is', () => {
  it('follows the picture chosen and the moment of a clip', async () => {
    const user = userEvent.setup();
    render(
      <PieceSpot>
        <SetViewer
          files={[
            file('a', 'image', 'feed'),
            file('b', 'image', 'feed'),
            file('c', 'video', 'clip'),
          ]}
          folder="/m"
          title="เล็บปีใหม่"
        />
        <output data-testid="spot">
          <Spot />
        </output>
      </PieceSpot>,
    );
    // The clip opens first in a set that has one.
    expect(screen.getByTestId('spot').textContent).toBe('คลิปที่ 1');
    const video = document.querySelector('video');
    if (video === null) throw new Error('no video');
    Object.defineProperty(video, 'currentTime', { value: 5.4, configurable: true });
    fireEvent.timeUpdate(video);
    expect(screen.getByTestId('spot').textContent).toBe('คลิปที่ 1 ตอน 0:05');
    await user.click(screen.getByRole('button', { name: /ภาพฟีด 2/ }));
    await user.click(screen.getByRole('button', { name: 'ภาพฟีดที่ 2' }));
    expect(screen.getByTestId('spot').textContent).toBe('ภาพฟีดที่ 2');
  });

  it('says nothing for a lone picture, and nothing once it is gone', () => {
    const { rerender } = render(
      <PieceSpot>
        <SetViewer files={[file('a', 'image', 'feed')]} folder="/m" title="โพสต์" />
        <output data-testid="spot">
          <Spot />
        </output>
      </PieceSpot>,
    );
    expect(screen.getByTestId('spot').textContent).toBe('none');
    rerender(
      <PieceSpot>
        <output data-testid="spot">
          <Spot />
        </output>
      </PieceSpot>,
    );
    expect(screen.getByTestId('spot').textContent).toBe('none');
  });
});

describe('PortalReviewForm with pinned notes', () => {
  it('pins each note to the picture on screen and sends them as one comment', async () => {
    const user = userEvent.setup();
    const seen: Record<string, FormDataEntryValue>[] = [];
    const action = vi.fn((_previous: FormState, form: FormData) => {
      seen.push(Object.fromEntries(form.entries()));
      return Promise.resolve<FormState>({ status: 'success', message: 'ส่งแล้ว' });
    });
    render(
      <PieceSpot>
        <SetViewer
          files={[
            file('a', 'image', 'feed'),
            file('b', 'image', 'feed'),
            file('c', 'image', 'feed'),
          ]}
          folder="/m"
          title="เล็บปีใหม่"
        />
        <PortalReviewForm action={action} idPrefix="c1" changesHint="ทีมจะแก้" pin />
      </PieceSpot>,
    );
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    expect(document.activeElement).toBe(screen.getByLabelText('อยากให้แก้ตรงไหน'));
    expect(screen.getByText('ภาพฟีดที่ 1')).toBeTruthy();
    const add = screen.getByRole('button', { name: 'เพิ่มอีกจุด' });
    expect(add).toHaveProperty('disabled', true);

    await user.type(screen.getByLabelText('อยากให้แก้ตรงไหน'), 'สีเข้มไป');
    await user.click(add);
    expect(screen.getByLabelText<HTMLTextAreaElement>('อยากให้แก้ตรงไหน').value).toBe('');
    expect(within(screen.getByRole('list', { name: 'จุดที่จะให้แก้' }))).toContain('สีเข้มไป');

    await user.click(screen.getByRole('button', { name: 'ภาพฟีดที่ 3' }));
    await user.type(screen.getByLabelText('อยากให้แก้ตรงไหน'), 'เปลี่ยนเป็นรูปหน้าร้าน');
    await user.click(screen.getByRole('button', { name: 'เพิ่มอีกจุด' }));
    await user.type(screen.getByLabelText('อยากให้แก้ตรงไหน'), 'ไม่ต้อง');
    await user.click(screen.getByRole('button', { name: 'ลบจุดที่ 2' }));
    await user.click(screen.getByRole('button', { name: 'ส่งให้ทีมแก้' }));

    expect(await screen.findByRole('status')).toBeTruthy();
    expect(seen).toEqual([
      { comment: 'ภาพฟีดที่ 1: สีเข้มไป\nภาพฟีดที่ 3: ไม่ต้อง', decision: 'request_changes' },
    ]);
  });

  it('marks the place pressed on the picture, only while a note is written', async () => {
    const user = userEvent.setup();
    const seen: Record<string, FormDataEntryValue>[] = [];
    const action = vi.fn((_previous: FormState, form: FormData) => {
      seen.push(Object.fromEntries(form.entries()));
      return Promise.resolve<FormState>({ status: 'success', message: 'ส่งแล้ว' });
    });
    render(
      <PieceSpot>
        <SetViewer
          files={[file('a', 'image', 'feed'), file('b', 'image', 'feed')]}
          folder="/m"
          title="เล็บปีใหม่"
        />
        <PortalReviewForm action={action} idPrefix="c3" changesHint="ทีมจะแก้" pin />
      </PieceSpot>,
    );
    expect(screen.queryByRole('button', { name: 'แตะตรงที่อยากให้แก้' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    const target = screen.getByRole('button', { name: 'แตะตรงที่อยากให้แก้' });
    target.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 300, height: 300, right: 300, bottom: 300 }) as DOMRect;
    fireEvent.click(target, { clientX: 280, clientY: 20, detail: 1 });
    expect(screen.getByTestId('mark')).toBeTruthy();
    expect(screen.getByText('ภาพฟีดที่ 1 มุมบนขวา')).toBeTruthy();
    await user.type(screen.getByLabelText('อยากให้แก้ตรงไหน'), 'ตัดโลโก้ออก');
    await user.click(screen.getByRole('button', { name: 'เพิ่มอีกจุด' }));
    // A new note starts with no mark.
    expect(screen.queryByTestId('mark')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'ส่งให้ทีมแก้' }));
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(seen[0]?.['comment']).toBe('ภาพฟีดที่ 1 มุมบนขวา: ตัดโลโก้ออก');
  });

  it('marks the middle from the keyboard, and stops marking when the box closes', async () => {
    const user = userEvent.setup();
    const action = vi.fn(() => Promise.resolve<FormState>({ status: 'idle' }));
    render(
      <PieceSpot>
        <SetViewer files={[file('a', 'image', 'feed')]} folder="/m" title="โพสต์" />
        <PortalReviewForm action={action} idPrefix="c4" changesHint="ทีมจะแก้" pin />
      </PieceSpot>,
    );
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    expect(screen.getByText('แตะบนภาพตรงที่อยากให้แก้ได้')).toBeTruthy();
    screen.getByRole('button', { name: 'แตะตรงที่อยากให้แก้' }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('ภาพ ตรงกลาง')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    expect(screen.queryByRole('button', { name: 'แตะตรงที่อยากให้แก้' })).toBeNull();
    expect(screen.queryByTestId('mark')).toBeNull();
  });

  it('sends the words the client changed in the caption, and stops a note too long', async () => {
    const user = userEvent.setup();
    const seen: Record<string, FormDataEntryValue>[] = [];
    const action = vi.fn((_previous: FormState, form: FormData) => {
      seen.push(Object.fromEntries(form.entries()));
      return Promise.resolve<FormState>({ status: 'success', message: 'ส่งแล้ว' });
    });
    render(
      <PortalReviewForm
        action={action}
        idPrefix="c5"
        changesHint="ทีมจะแก้"
        pin
        caption="เจล 790 บาท"
        next="next-piece"
      />,
    );
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    await user.click(screen.getByRole('button', { name: 'แก้คำในแคปชันเอง' }));
    const words = screen.getByLabelText<HTMLTextAreaElement>('แคปชันที่อยากได้');
    expect(words.value).toBe('เจล 790 บาท');
    await user.clear(words);
    await user.type(words, 'เจล 750 บาท');
    expect(screen.getByRole('list', { name: 'คำที่เปลี่ยน' }).textContent).toBe('แก้ "790" เป็น "750"');
    await user.type(screen.getByLabelText('อยากให้แก้ตรงไหน'), 'ราคาผิด');
    await user.click(screen.getByRole('button', { name: 'ส่งให้ทีมแก้' }));
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(seen).toEqual([
      {
        comment: 'ราคาผิด\nแคปชัน: แก้ "790" เป็น "750"',
        decision: 'request_changes',
        next: 'next-piece',
      },
    ]);
  });

  it('says when the note is too long to send', async () => {
    const user = userEvent.setup();
    const action = vi.fn(() => Promise.resolve<FormState>({ status: 'idle' }));
    render(
      <PortalReviewForm action={action} idPrefix="c6" changesHint="ทีมจะแก้" pin caption="สั้น" />,
    );
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    await user.click(screen.getByRole('button', { name: 'แก้คำในแคปชันเอง' }));
    fireEvent.change(screen.getByLabelText('แคปชันที่อยากได้'), {
      target: { value: `สั้น ${'ยาว '.repeat(800)}` },
    });
    expect(screen.getByRole('alert').textContent).toMatch(/ยาวเกินไป/);
    await user.click(screen.getByRole('button', { name: 'ใช้แคปชันเดิม' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is a plain box without a place to point at', async () => {
    const user = userEvent.setup();
    const action = vi.fn(() => Promise.resolve<FormState>({ status: 'idle' }));
    render(<PortalReviewForm action={action} idPrefix="c2" changesHint="ทีมจะแก้" pin />);
    await user.click(screen.getByRole('button', { name: 'ขอให้แก้ไข' }));
    expect(screen.queryByRole('button', { name: 'เพิ่มอีกจุด' })).toBeNull();
    expect(screen.queryByText(/จุดนี้/)).toBeNull();
  });
});

function within(list: HTMLElement): string {
  return list.textContent;
}
