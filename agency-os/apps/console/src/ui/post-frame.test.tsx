// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Caption, FeedCard, TallFrame } from './post-frame';
import type { PostLook } from './post-look';

afterEach(cleanup);

const look = (overrides: Partial<PostLook> = {}): PostLook => ({
  channel: 'instagram',
  brandName: 'Faculty Nails',
  caption: 'ลายปีใหม่ 5 แบบ',
  hashtags: ['ทำเล็บ', 'พระราม3'],
  ...overrides,
});

const LONG = 'บรรทัดแรก\nบรรทัดสอง\nบรรทัดสาม จองทาง LINE';

describe('Caption', () => {
  it('shows the words with their hashtags, and Instagram starts with the page name', () => {
    render(<Caption look={look()} withName />);
    const words = screen.getByText(/ลายปีใหม่ 5 แบบ/);
    expect(words.textContent).toBe('Faculty Nails ลายปีใหม่ 5 แบบ #ทำเล็บ #พระราม3');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('cuts a long caption to two lines and opens it on request', () => {
    render(<Caption look={look({ caption: LONG, hashtags: [] })} />);
    const more = screen.getByRole('button', { name: 'เพิ่มเติม' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText(/บรรทัดแรก/).className).toContain('line-clamp-2');
    fireEvent.click(more);
    expect(screen.getByRole('button', { name: 'ย่อลง' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/บรรทัดแรก/).className).not.toContain('line-clamp-2');
  });

  it('shows nothing for a post without words', () => {
    const { container } = render(<Caption look={look({ caption: '', hashtags: [] })} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('FeedCard', () => {
  it('puts Instagram words under the picture', () => {
    render(
      <FeedCard look={look()}>
        <img alt="ภาพที่ 1" src="/m/1" />
      </FeedCard>,
    );
    const card = screen.getByRole('article', { name: 'ตัวอย่างโพสต์บน Faculty Nails' });
    const picture = screen.getByRole('img', { name: 'ภาพที่ 1' });
    const words = screen.getByText(/ลายปีใหม่/);
    expect(card.contains(picture)).toBe(true);
    expect(picture.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('puts Facebook words above the picture, with its buttons', () => {
    render(
      <FeedCard look={look({ channel: 'facebook' })}>
        <img alt="ภาพที่ 1" src="/m/1" />
      </FeedCard>,
    );
    const picture = screen.getByRole('img', { name: 'ภาพที่ 1' });
    const words = screen.getByText(/ลายปีใหม่/);
    expect(picture.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(screen.getByText('เมื่อสักครู่ · สาธารณะ')).toBeTruthy();
    expect(screen.getByText('แชร์')).toBeTruthy();
  });

  it('is a post of words when there is no file', () => {
    render(<FeedCard look={look({ channel: 'facebook' })} />);
    expect(screen.getByText(/ลายปีใหม่/)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('TallFrame', () => {
  it('lays a clip’s words over its bottom', () => {
    render(
      <TallFrame look={look()}>
        <video aria-label="คลิปที่ 1" />
      </TallFrame>,
    );
    expect(screen.getByRole('article', { name: 'ตัวอย่างคลิปบน Faculty Nails' })).toBeTruthy();
    expect(screen.getByText(/ลายปีใหม่/)).toBeTruthy();
  });

  it('shows a story’s place in the run and no caption, as stories have none', () => {
    render(
      <TallFrame look={look()} story={{ at: 2, of: 5 }}>
        <img alt="สตอรี่ที่ 2" src="/m/2" />
      </TallFrame>,
    );
    expect(screen.getByRole('article', { name: 'ตัวอย่างสตอรี่บน Faculty Nails' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'สตอรี่ที่ 2 จาก 5' })).toBeTruthy();
    expect(screen.queryByText(/ลายปีใหม่/)).toBeNull();
  });
});
