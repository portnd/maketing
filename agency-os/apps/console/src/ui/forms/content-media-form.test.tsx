// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IMAGE_ID, imageFile, VIDEO_ID, videoFile } from '../../../test/content-media-fixtures';
import type { FormState } from '../../server/actions/form-state';
import { clipLength, ContentMediaGallery } from '../content-media';
import { ContentMediaForm } from './content-media-form';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SAVED: FormState = { status: 'success', message: 'บันทึกสื่อของโพสต์แล้ว' };

function show(
  files = [imageFile(), videoFile()],
  library = files,
  answer: () => Promise<Response> = () => Promise.resolve(Response.json({ id: 'new' })),
) {
  const action = vi.fn((_ids: readonly string[]) => Promise.resolve(SAVED));
  const send = vi
    .fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockImplementation(answer);
  vi.stubGlobal('fetch', send);
  render(
    <ContentMediaForm
      files={files}
      library={library}
      folder="/content-media/t/b"
      action={action}
    />,
  );
  return { action, send };
}

const photo = (name = 'roof.jpg') => new File(['x'], name, { type: 'image/jpeg' });
const picker = () => screen.getByLabelText<HTMLInputElement>('เพิ่มรูปหรือวิดีโอ');
const uploadButton = () => screen.getByRole('button', { name: 'อัปโหลด' });

describe('ContentMediaGallery', () => {
  it('shows pictures and clips in order, and says what AI made', () => {
    render(<ContentMediaGallery files={[imageFile(), videoFile()]} folder="/content-media/t/b" />);
    expect(screen.getByAltText('ราคาหลังคาเมทัลชีท').getAttribute('src')).toBe(
      `/content-media/t/b/${IMAGE_ID}`,
    );
    expect(screen.getByLabelText('สื่อชิ้นที่ 2').tagName).toBe('VIDEO');
    expect(screen.getByText('สร้างด้วย AI')).toBeTruthy();
    expect(screen.getByText(/1:05 นาที/)).toBeTruthy();
  });

  it('says when there is nothing, and reads lengths plainly', () => {
    render(<ContentMediaGallery files={[]} folder="/x" />);
    expect(screen.getByText(/ยังไม่มีรูปหรือวิดีโอ/)).toBeTruthy();
    expect([200, 15_000, 60_000].map(clipLength)).toEqual(['0:01', '0:15', '1:00']);
  });
});

describe('ContentMediaForm', () => {
  it('reorders, removes and reuses files, saving each time', async () => {
    const user = userEvent.setup();
    const spare = imageFile({ id: 'spare', altText: 'รูปในคลัง' });
    const { action } = show([imageFile(), videoFile()], [imageFile(), spare]);
    await user.click(screen.getByRole('button', { name: 'เลื่อนขึ้นก่อน' }));
    const [removeFirst] = screen.getAllByRole('button', { name: 'เอาออกจากโพสต์' });
    if (removeFirst) await user.click(removeFirst);
    await user.click(screen.getByText(/เลือกจากคลังสื่อ/));
    await user.click(screen.getByRole('button', { name: 'ใส่ในโพสต์' }));
    expect(action.mock.calls).toEqual([
      [[VIDEO_ID, IMAGE_ID]],
      [[VIDEO_ID]],
      [[IMAGE_ID, VIDEO_ID, 'spare']],
    ]);
    expect((await screen.findByRole('status')).textContent).toBe('บันทึกสื่อของโพสต์แล้ว');
  });

  it('uploads with what the file is, then adds it to the post', async () => {
    const user = userEvent.setup();
    const { action, send } = show([imageFile()]);
    await user.selectOptions(screen.getByLabelText('ไฟล์นี้เป็น'), 'ai_generated');
    await user.upload(picker(), photo());
    await user.click(uploadButton());
    await waitFor(() => {
      expect(action).toHaveBeenCalledWith([IMAGE_ID, 'new']);
    });
    expect(send.mock.calls[0]?.[0]).toBe('/content-media/t/b?origin=ai_generated');
    expect(send.mock.calls[0]?.[1]).toMatchObject({ method: 'POST' });
  });

  it('keeps what arrived when a later file is refused, and says why', async () => {
    const user = userEvent.setup();
    let count = 0;
    const { action } = show([], [], () => {
      count += 1;
      return Promise.resolve(
        count === 1
          ? Response.json({ id: 'first' })
          : Response.json({ message: 'ใช้ไฟล์นี้ไม่ได้' }, { status: 400 }),
      );
    });
    await user.upload(picker(), [photo('a.jpg'), photo('b.jpg')]);
    await user.click(uploadButton());
    expect((await screen.findByRole('alert')).textContent).toBe('ใช้ไฟล์นี้ไม่ได้');
    expect(action).toHaveBeenCalledExactlyOnceWith(['first']);
  });

  it('explains a lost connection and an answer that is not JSON', async () => {
    const user = userEvent.setup();
    const { action, send } = show([], [], () => Promise.reject(new TypeError('Failed to fetch')));
    await user.upload(picker(), photo());
    await user.click(uploadButton());
    expect((await screen.findByRole('alert')).textContent).toContain('การเชื่อมต่อขาด');
    send.mockResolvedValue(new Response('<html>', { status: 502 }));
    await user.click(uploadButton());
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('ส่งไฟล์ไม่สำเร็จ');
    });
    expect(action).not.toHaveBeenCalled();
  });

  it('checks the choice before sending anything', async () => {
    const user = userEvent.setup();
    const { send } = show();
    const alert = () => screen.getByRole('alert').textContent;
    await user.click(uploadButton());
    expect(alert()).toBe('เลือกไฟล์ก่อน');
    const many = Array.from({ length: 9 }, (_, index) => photo(`${String(index)}.jpg`));
    fireEvent.change(picker(), { target: { files: many } });
    await user.click(uploadButton());
    expect(alert()).toContain('ไม่เกิน 10 ไฟล์');
    const heavy = photo('heavy.jpg');
    Object.defineProperty(heavy, 'size', { value: 9 * 1024 * 1024 });
    fireEvent.change(picker(), { target: { files: [heavy] } });
    await user.click(uploadButton());
    expect(alert()).toContain('heavy.jpg ใหญ่เกินไป');
    expect(send).not.toHaveBeenCalled();
  });
});
