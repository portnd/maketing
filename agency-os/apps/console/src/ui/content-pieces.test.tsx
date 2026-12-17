// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IMAGE_ID, imageFile, VIDEO_ID, videoFile } from '../../test/content-media-fixtures';
import type { ContentItem } from '../server/api/client';
import { filesText, megabytes, PieceGrid, PieceRows, StageTag } from './content-cards';
import { clipLength } from './content-media';
import { captionText, ReadyFiles } from './ready-files';
import { SetViewer } from './set-viewer';

afterEach(cleanup);

const FOLDER = '/content-media/t/b';
const item = (overrides: Partial<ContentItem> = {}): ContentItem => ({
  id: '01938f3e-0000-7000-8000-0000000000c1',
  brandId: '01938f3e-0000-7000-8000-000000000002',
  format: 'media_set',
  channel: 'multi',
  audience: 'b2c',
  language: 'th',
  title: 'ตาแมว สามสี',
  body: 'ทำตาแมวสามสีในมือเดียว',
  hashtags: ['ทำเล็บ', 'ตาแมว'],
  mediaLinks: [],
  status: 'in_review',
  allowedActions: [],
  trendSignalIds: [],
  campaign: 'ct-0000000000c1',
  createdBy: { type: 'user', id: 'u' },
  createdAt: '2026-12-17T03:00:00.000Z',
  updatedAt: '2026-12-17T03:00:00.000Z',
  media: { coverId: IMAGE_ID, clipId: VIDEO_ID, clips: 1, feed: 5, stories: 5, bytes: 12_582_912 },
  ...overrides,
});
const itemHref = (id: string) => `/items/${id}`;

describe('pieces of work', () => {
  it('shows the cover, the files and the step of each piece', () => {
    const { container } = render(
      <PieceGrid items={[item()]} itemHref={itemHref} folder={FOLDER} label="งาน" />,
    );
    const link = screen.getByRole('link', { name: /ตาแมว สามสี/ });
    expect(link.getAttribute('href')).toBe(`/items/${item().id}`);
    expect(link.textContent).toContain('คลิป 1 ภาพฟีด 5 สตอรี่ 5');
    expect(link.textContent).toContain('รอเราตรวจ');
    expect(container.querySelector('img')?.getAttribute('src')).toBe(`${FOLDER}/${IMAGE_ID}`);
  });

  it('falls back to the clip, then to the words, and can leave the step out', () => {
    const { container } = render(
      <PieceGrid
        items={[
          item({ media: { clipId: VIDEO_ID, clips: 1, feed: 0, stories: 0, bytes: 1 } }),
          (({ media: _none, ...rest }) => ({ ...rest, id: 'i2', body: '', mediaNotes: 'ขอคลิป' }))(
            item(),
          ),
          (({ media: _none, ...rest }) => ({ ...rest, id: 'i3', body: '' }))(item()),
        ]}
        itemHref={itemHref}
        folder={FOLDER}
        label="งาน"
        withStage={false}
      />,
    );
    expect(container.querySelector('video')?.getAttribute('src')).toBe(
      `${FOLDER}/${VIDEO_ID}#t=0.5`,
    );
    expect(screen.getByText('ขอคลิป')).toBeTruthy();
    expect(screen.getByText('ยังไม่มีไฟล์')).toBeTruthy();
    expect(screen.getAllByText('ชุดไฟล์ (คลิป ฟีด สตอรี่)')).toHaveLength(2);
    expect(screen.queryByText('รอเราตรวจ')).toBeNull();
  });

  it('lists pieces as rows, and names the archive', () => {
    const { media: _none, ...bare } = item({ id: 'i2', title: 'ยังไม่มีไฟล์', status: 'idea' });
    render(<PieceRows items={[item(), bare]} itemHref={itemHref} folder={FOLDER} label="งาน" />);
    const rows = within(screen.getByRole('list', { name: 'งาน' })).getAllByRole('listitem');
    expect(rows[1]?.textContent).toContain('กำลังผลิต');
    cleanup();
    render(<StageTag status="client_review" />);
    expect(screen.getByText('รอลูกค้าอนุมัติ')).toBeTruthy();
    render(<StageTag status="client_review" forClient />);
    expect(screen.getByText('รออนุมัติ')).toBeTruthy();
    render(<StageTag status="archived" />);
    expect(screen.getByText('เก็บเข้าคลัง')).toBeTruthy();
  });

  it('writes counts, sizes and lengths plainly', () => {
    expect(filesText({ clips: 0, feed: 0, stories: 0, bytes: 0 })).toBeUndefined();
    expect([megabytes(10), megabytes(12_582_912)]).toEqual(['1 MB', '12 MB']);
    expect([200, 15_000, 65_400].map(clipLength)).toEqual(['0:01', '0:15', '1:05']);
  });
});

describe('SetViewer', () => {
  const files = [
    videoFile(),
    imageFile(),
    imageFile({ id: 'f2', altText: 'ราคาในภาพที่สอง' }),
    imageFile({ id: 's1', use: 'story', mimeType: 'image/png' }),
  ];

  it('opens on the clip, then moves through each kind one file at a time', async () => {
    const user = userEvent.setup();
    render(<SetViewer files={files} folder={FOLDER} title="ตาแมว" downloadable />);
    expect(screen.getByLabelText('ตาแมว คลิปที่ 1').tagName).toBe('VIDEO');
    expect(screen.getByText('สร้างด้วย AI')).toBeTruthy();
    expect(screen.getByText(/1:05 นาที/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'ภาพฟีด 2' }));
    expect(screen.getByAltText('ราคาหลังคาเมทัลชีท').getAttribute('src')).toBe(
      `${FOLDER}/${IMAGE_ID}`,
    );
    await user.click(screen.getByRole('button', { name: 'ภาพฟีดที่ 2' }));
    expect(screen.getByAltText('ราคาในภาพที่สอง')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'ดาวน์โหลดไฟล์นี้' });
    expect([link.getAttribute('href'), link.getAttribute('download')]).toEqual([
      `${FOLDER}/f2`,
      'feed-2.jpg',
    ]);

    await user.click(screen.getByRole('button', { name: 'สตอรี่ 1' }));
    expect(screen.getByRole('link').getAttribute('download')).toBe('story-1.png');
  });

  it('keeps unfinished work in the system, and says when there is nothing', () => {
    const { altText: _none, ...plain } = imageFile();
    render(<SetViewer files={[plain]} folder={FOLDER} title="ตาแมว" />);
    expect(screen.getByAltText('ตาแมว ภาพฟีดที่ 1')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    render(<SetViewer files={[]} folder={FOLDER} title="ตาแมว" />);
    expect(screen.getByText('ยังไม่มีรูปหรือวิดีโอ')).toBeTruthy();
  });

  it('lets two clips be told apart', async () => {
    const user = userEvent.setup();
    render(
      <SetViewer files={[videoFile(), { ...videoFile(), id: 'v2' }]} folder={FOLDER} title="ก" />,
    );
    await user.click(screen.getByRole('button', { name: 'คลิปที่ 2' }));
    expect(screen.getByLabelText('ก คลิปที่ 2').getAttribute('src')).toBe(`${FOLDER}/v2`);
  });
});

describe('ReadyFiles', () => {
  it('offers the whole set and its caption', async () => {
    const user = userEvent.setup();
    render(
      <ReadyFiles items={[item({ status: 'approved' })]} itemHref={itemHref} folder={FOLDER} />,
    );
    expect(screen.getByText(/รวม 12 MB/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ดาวน์โหลดทั้งชุด' }).getAttribute('href')).toBe(
      `${FOLDER}/items/${item().id}/archive`,
    );
    await user.click(screen.getByRole('button', { name: 'คัดลอกแคปชัน' }));
    expect(await screen.findByText('คัดลอกแล้ว')).toBeTruthy();
    expect(await navigator.clipboard.readText()).toBe('ทำตาแมวสามสีในมือเดียว\n\n#ทำเล็บ #ตาแมว');
  });

  it('says when the browser refuses to copy', async () => {
    const user = userEvent.setup();
    render(<ReadyFiles items={[item()]} itemHref={itemHref} folder={FOLDER} />);
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    await user.click(screen.getByRole('button', { name: 'คัดลอกแคปชัน' }));
    await waitFor(() => {
      expect(screen.getByText(/คัดลอกไม่ได้/)).toBeTruthy();
    });
  });

  it('offers no download for words alone, and no caption when there is none', () => {
    const { media: _none, ...words } = item({ body: '', hashtags: [] });
    render(<ReadyFiles items={[words]} itemHref={itemHref} folder={FOLDER} />);
    expect(screen.getByText('มีแต่ข้อความ')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'ดาวน์โหลดทั้งชุด' })).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(captionText({ body: 'ก', hashtags: [] })).toBe('ก');
  });
});
