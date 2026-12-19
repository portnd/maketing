// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { IMAGE_ID, imageFile, VIDEO_ID, videoFile } from '../../test/content-media-fixtures';
import type { PostLook } from './post-look';
import { SetViewer } from './set-viewer';

afterEach(cleanup);

const post: PostLook = {
  channel: 'instagram',
  brandName: 'Faculty Nails',
  caption: 'ลายปีใหม่',
  hashtags: [],
};

describe('SetViewer', () => {
  it('shows the team a file with its size', () => {
    render(<SetViewer files={[imageFile()]} folder="/m" title="งาน" />);
    expect(screen.getByText(/1080×1350/)).toBeTruthy();
    expect(screen.queryByRole('article')).toBeNull();
  });

  it('shows the client the post as its app will, without file sizes', () => {
    render(<SetViewer files={[imageFile()]} folder="/m" title="งาน" post={post} />);
    expect(screen.getByRole('article', { name: 'ตัวอย่างโพสต์บน Faculty Nails' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'ราคาหลังคาเมทัลชีท' }).getAttribute('src')).toBe(
      `/m/${IMAGE_ID}`,
    );
    expect(screen.queryByText(/1080×1350/)).toBeNull();
  });

  it('lets the client see the file alone, and the post again, saying which is on', () => {
    render(<SetViewer files={[imageFile()]} folder="/m" title="งาน" post={post} />);
    const asPost = screen.getByRole('button', { name: 'แบบโพสต์' });
    const alone = screen.getByRole('button', { name: 'ไฟล์อย่างเดียว' });
    expect(asPost.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(alone);
    expect(screen.queryByRole('article')).toBeNull();
    expect(alone.getAttribute('aria-pressed')).toBe('true');
    expect(asPost.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(asPost);
    expect(screen.getByRole('article')).toBeTruthy();
  });

  it('steps through a set with arrows and says where the reader is', () => {
    const second = { ...imageFile(), id: 'second' };
    render(<SetViewer files={[imageFile(), second]} folder="/m" title="งาน" post={post} />);
    const back = screen.getByRole('button', { name: 'ภาพฟีดก่อนหน้า' });
    const on = screen.getByRole('button', { name: 'ภาพฟีดถัดไป' });
    expect(screen.getByText('ภาพฟีดที่ 1 จาก 2')).toBeTruthy();
    expect(back).toHaveProperty('disabled', true);
    fireEvent.click(on);
    expect(screen.getByText('ภาพฟีดที่ 2 จาก 2')).toBeTruthy();
    expect(on).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'ภาพฟีดที่ 2' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(back);
    expect(screen.getByText('ภาพฟีดที่ 1 จาก 2')).toBeTruthy();
  });

  it('has no arrows for a lone file', () => {
    render(<SetViewer files={[imageFile()]} folder="/m" title="งาน" post={post} />);
    expect(screen.queryByRole('button', { name: 'ภาพฟีดถัดไป' })).toBeNull();
  });

  it('plays a clip on the tall screen', () => {
    render(<SetViewer files={[videoFile()]} folder="/m" title="งาน" post={post} />);
    expect(screen.getByRole('article', { name: 'ตัวอย่างคลิปบน Faculty Nails' })).toBeTruthy();
    expect(screen.getByLabelText('งาน คลิปที่ 1').getAttribute('src')).toBe(`/m/${VIDEO_ID}`);
    expect(screen.getByRole('button', { name: 'เล่นคลิป' })).toBeTruthy();
  });

  it('shows a post of words when there are no files yet', () => {
    render(
      <SetViewer files={[]} folder="/m" title="งาน" post={{ ...post, channel: 'facebook' }} />,
    );
    expect(screen.getByText('ลายปีใหม่')).toBeTruthy();
    expect(screen.queryByText('ยังไม่มีรูปหรือวิดีโอ')).toBeNull();
  });

  it('shows clips in the strip as a frame of the clip, not a number', () => {
    const second = { ...videoFile(), id: 'clip-2' };
    render(<SetViewer files={[videoFile(), second]} folder="/m" title="งาน" />);
    const strip = screen.getByRole('list', { name: 'คลิปทั้งหมด' });
    expect(strip.querySelectorAll('video')).toHaveLength(2);
    expect(strip.textContent).not.toMatch(/คลิป \d/);
  });
});
