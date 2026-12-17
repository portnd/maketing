// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { before, nearest, Reel, turned, type ReelPiece } from './reel';
import { useRoom } from './room-light';

vi.mock('./room-light', () => ({ useRoom: vi.fn() }));

const piece = (id: string, extra: Partial<ReelPiece> = {}): ReelPiece => ({
  id,
  title: `งาน ${id}`,
  href: `/items/${id}`,
  line: `บรรทัด ${id}`,
  action: 'เปิดดู',
  imageSrc: `/m/${id}.jpg`,
  clipSrc: `/m/${id}.mp4`,
  ...extra,
});

let calm = false;
const scrollTo = vi.fn();
beforeEach(() => {
  calm = false;
  scrollTo.mockClear();
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return calm;
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  // Posters 100 px wide, side by side, in a window of 100 px.
  Object.defineProperties(HTMLElement.prototype, {
    offsetWidth: { configurable: true, get: () => 100 },
    clientWidth: { configurable: true, get: () => 100 },
    offsetLeft: {
      configurable: true,
      get(this: HTMLElement) {
        return [...(this.parentElement?.children ?? [])].indexOf(this) * 100;
      },
    },
    scrollTo: { configurable: true, value: scrollTo },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the order of the posters', () => {
  it('opens on the most urgent piece with others on both sides', () => {
    expect(turned([1, 2, 3, 4, 5])).toEqual([4, 5, 1, 2, 3]);
    expect(turned([1, 2])).toEqual([2, 1]);
    expect(turned([1])).toEqual([1]);
    expect([0, 1, 2, 3, 4, 12].map(before)).toEqual([0, 0, 1, 1, 2, 2]);
  });

  it('finds the poster in the middle', () => {
    expect(nearest(260, [50, 150, 250, 350])).toBe(2);
    expect(nearest(0, [])).toBe(0);
  });
});

describe('Reel', () => {
  const pieces = ['a', 'b', 'c'].map((id) => piece(id));
  const row = () => screen.getByRole('list', { name: 'งาน' });

  it('shows the first piece in the middle, playing, with its button', () => {
    const { container } = render(<Reel pieces={pieces} label="งาน" />);
    expect(row().scrollLeft).toBe(100);
    expect(screen.getByRole('heading', { name: 'งาน a' })).toBeTruthy();
    expect(screen.getByText('บรรทัด a')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'เปิดดู' }).getAttribute('href')).toBe('/items/a');
    expect(container.querySelectorAll('video')).toHaveLength(1);
    expect(container.querySelector('video')?.getAttribute('src')).toBe('/m/a.mp4');
    expect(vi.mocked(useRoom)).toHaveBeenLastCalledWith({ src: '/m/a.mp4', kind: 'video' });
  });

  it('follows the scroll', () => {
    render(<Reel pieces={pieces} label="งาน" />);
    row().scrollLeft = 210;
    fireEvent.scroll(row());
    expect(screen.getByRole('heading', { name: 'งาน b' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'งาน b' }).getAttribute('aria-current')).toBe('true');
  });

  it('brings a poster to the middle before opening it', async () => {
    const user = userEvent.setup();
    render(<Reel pieces={pieces} label="งาน" />);
    await user.click(screen.getByRole('link', { name: 'งาน c' }));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, behavior: 'smooth' });
    scrollTo.mockClear();
    fireEvent.keyUp(screen.getByRole('link', { name: 'งาน b' }), { key: 'Tab' });
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 200, behavior: 'smooth' });
    scrollTo.mockClear();
    // The one in the middle simply opens.
    const open = fireEvent.click(screen.getByRole('link', { name: 'งาน a' }), { metaKey: true });
    expect(open).toBe(true);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('can be paused', async () => {
    const user = userEvent.setup();
    const { container } = render(<Reel pieces={pieces} label="งาน" />);
    await user.click(screen.getByRole('button', { name: 'หยุดคลิป' }));
    expect(container.querySelector('video')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'เล่นคลิป' }));
    expect(container.querySelector('video')).not.toBeNull();
  });

  it('stays still for a reader who asked for less motion', () => {
    calm = true;
    const { container } = render(<Reel pieces={pieces} label="งาน" />);
    expect(container.querySelector('video')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(vi.mocked(useRoom)).toHaveBeenLastCalledWith({ src: '/m/a.jpg', kind: 'image' });
  });

  it('stands in for what a piece does not have yet', () => {
    const { imageSrc: _image, ...clipOnly } = piece('v');
    const { clipSrc: _clip, ...words } = { ...clipOnly, id: 'w', title: 'งาน w', words: 'ขอคลิป' };
    const { words: _words, ...nothing } = { ...words, id: 'n', title: 'งาน n' };
    const { container } = render(<Reel pieces={[words, clipOnly, nothing]} label="งาน" />);
    expect(screen.getByText('ขอคลิป')).toBeTruthy();
    expect(screen.getByText('ยังไม่มีไฟล์')).toBeTruthy();
    expect(container.querySelector('video')?.getAttribute('src')).toBe('/m/v.mp4#t=0.5');
    expect(vi.mocked(useRoom)).toHaveBeenLastCalledWith(undefined);
  });

  it('is nothing without pieces', () => {
    expect(render(<Reel pieces={[]} label="งาน" />).container.childElementCount).toBe(0);
  });
});
