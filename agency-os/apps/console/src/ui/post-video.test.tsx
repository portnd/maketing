// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clock, PostVideo } from './post-video';

afterEach(cleanup);

const play = vi.fn(function (this: HTMLMediaElement) {
  this.dispatchEvent(new Event('play'));
  return Promise.resolve();
});
const pause = vi.fn(function (this: HTMLMediaElement) {
  this.dispatchEvent(new Event('pause'));
});
let paused = true;
beforeEach(() => {
  paused = true;
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => paused);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    paused = false;
    return play.call(this);
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    paused = true;
    pause.call(this);
  });
});

describe('clock', () => {
  it('reads seconds as minutes and seconds', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(9.7)).toBe('0:09');
    expect(clock(65)).toBe('1:05');
    expect(clock(-3)).toBe('0:00');
  });
});

describe('PostVideo', () => {
  it('starts stopped with sound, and plays and stops when the picture is pressed', () => {
    render(<PostVideo src="/m/clip" label="คลิปที่ 1" onMoment={vi.fn()} />);
    const video = screen.getByLabelText<HTMLVideoElement>('คลิปที่ 1');
    expect(video.muted).toBe(false);
    expect(video.autoplay).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'เล่นคลิป' }));
    expect(play).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'หยุดคลิป' }));
    expect(pause).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'เล่นคลิป' })).toBeTruthy();
  });

  it('turns the sound off and on', () => {
    render(<PostVideo src="/m/clip" label="คลิปที่ 1" onMoment={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'ปิดเสียง' }));
    expect(screen.getByLabelText<HTMLVideoElement>('คลิปที่ 1').muted).toBe(true);
    expect(screen.getByRole('button', { name: 'เปิดเสียง' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('goes to the moment chosen on the line, and reports every move of the clip', () => {
    const onMoment = vi.fn();
    render(<PostVideo src="/m/clip" label="คลิปที่ 1" onMoment={onMoment} />);
    const video = screen.getByLabelText<HTMLVideoElement>('คลิปที่ 1');
    Object.defineProperty(video, 'duration', { value: 9, configurable: true });
    fireEvent.loadedMetadata(video);
    fireEvent.change(screen.getByRole('slider', { name: 'ตำแหน่งในคลิป' }), {
      target: { value: '4.5' },
    });
    expect(video.currentTime).toBe(4.5);
    fireEvent.seeked(video);
    fireEvent.timeUpdate(video);
    expect(onMoment).toHaveBeenCalledTimes(2);
    expect(onMoment).toHaveBeenCalledWith(video);
  });
});
