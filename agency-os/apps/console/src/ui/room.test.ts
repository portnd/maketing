// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { luminance, readRoom, ROOM_LIGHT, roomColour } from './room';

const flat = (...pixels: readonly (readonly [number, number, number])[]) =>
  pixels.flatMap((pixel) => [...pixel, 255]);
const parts = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
const colour = (...pixels: readonly (readonly [number, number, number])[]) =>
  parts(roomColour(flat(...pixels)) ?? '');

describe('roomColour', () => {
  it('keeps the hue of the picture', () => {
    const [r, g, b] = colour([30, 70, 220]);
    expect(b).toBeGreaterThan(Math.max(r, g) * 1.5);
    const [r2, g2, b2] = colour([88, 184, 101]);
    expect(g2).toBeGreaterThan(Math.max(r2, b2) * 1.5);
  });

  it('follows the colour that covers most of it, not a small bright spot', () => {
    const [r, , b] = colour([40, 60, 200], [40, 60, 200], [40, 60, 200], [255, 60, 40]);
    expect(b).toBeGreaterThan(r);
  });

  it('is dark enough for words, whatever the hue', () => {
    for (let hue = 0; hue < 360; hue += 5) {
      const wave = (shift: number) =>
        Math.round(127.5 + 127.5 * Math.cos(((hue - shift) * Math.PI) / 180));
      expect(luminance(colour([wave(0), wave(120), wave(240)]))).toBeLessThanOrEqual(ROOM_LIGHT);
    }
  });

  it.each([
    ['nothing', []],
    ['black and white', flat([0, 0, 0], [255, 255, 255])],
    ['grey', flat([120, 121, 122])],
  ])('has no colour for %s', (_name, pixels) => {
    expect(roomColour(pixels)).toBeUndefined();
  });
});

describe('readRoom', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const canvas = (data = flat([30, 70, 220])) => {
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage,
      getImageData: () => ({ data }),
    } as unknown as RenderingContext);
    return drawImage;
  };

  it('reads a picture once', async () => {
    const decode = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal(
      'Image',
      class {
        src = '';
        decode = decode;
      },
    );
    canvas();
    const first = await readRoom({ src: '/a.jpg', kind: 'image' });
    expect(first).toMatch(/^#[0-9a-f]{6}$/);
    expect(await readRoom({ src: '/a.jpg', kind: 'image' })).toBe(first);
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it('gives up on a picture that cannot be read, and tries it again later', async () => {
    const decode = vi.fn().mockRejectedValue(new Error('broken'));
    vi.stubGlobal(
      'Image',
      class {
        src = '';
        decode = decode;
      },
    );
    expect(await readRoom({ src: '/b.jpg', kind: 'image' })).toBeUndefined();
    expect(await readRoom({ src: '/b.jpg', kind: 'image' })).toBeUndefined();
    expect(decode).toHaveBeenCalledTimes(2);
  });

  it('reads a clip a moment in, then lets go of it', async () => {
    const drawImage = canvas();
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue();
    // The clip is made out of sight, so it is caught as its address is set.
    let clip: HTMLVideoElement | undefined;
    vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (
      this: HTMLMediaElement,
      src: string,
    ) {
      clip = this as HTMLVideoElement;
      clip.setAttribute('src', src);
    });
    vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(24);
    const reading = readRoom({ src: '/c.mp4', kind: 'video' });
    clip?.dispatchEvent(new Event('loadedmetadata'));
    expect(clip?.currentTime).toBe(1);
    clip?.dispatchEvent(new Event('seeked'));
    expect(await reading).toMatch(/^#/);
    expect(drawImage).toHaveBeenCalledWith(clip, 0, 0, 24, 24);
    expect(clip?.hasAttribute('src')).toBe(false);
    expect(load).toHaveBeenCalled();

    const broken = readRoom({ src: '/d.mp4', kind: 'video' });
    clip?.dispatchEvent(new Event('error'));
    expect(await broken).toBeUndefined();
  });
});
