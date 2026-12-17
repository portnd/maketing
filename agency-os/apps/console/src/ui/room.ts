/**
 * The colour of the room (ADR 0057): the light a piece of work throws on the page around it,
 * read from the work itself and always dark enough for the page's words.
 */

/** The brightest a room may get (relative luminance); the theme's contrast is tested against it. */
export const ROOM_LIGHT = 0.055;

type Rgb = readonly [number, number, number];

const linear = (part: number): number =>
  part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;

/** WCAG relative luminance of a colour whose parts run from 0 to 1. */
export const luminance = ([r, g, b]: Rgb): number =>
  0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

function hsl(hue: number, saturation: number, lightness: number): Rgb {
  const reach = saturation * Math.min(lightness, 1 - lightness);
  const part = (n: number) => {
    const k = (n + hue / 30) % 12;
    return lightness - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [part(0), part(8), part(4)];
}

const BINS = 24;

/**
 * The hue that covers most of the picture, vivid pixels counting more, as a dark colour. Undefined
 * for a picture without a colour of its own: the room keeps its usual one.
 */
export function roomColour(pixels: ArrayLike<number>): string | undefined {
  const weight = new Array<number>(BINS).fill(0);
  const count = Math.floor(pixels.length / 4);
  for (let at = 0; at < count; at += 1) {
    const r = (pixels[at * 4] ?? 0) / 255;
    const g = (pixels[at * 4 + 1] ?? 0) / 255;
    const b = (pixels[at * 4 + 2] ?? 0) / 255;
    const high = Math.max(r, g, b);
    const chroma = high - Math.min(r, g, b);
    // Greys, whites and blacks have no hue to speak of.
    if (chroma < 0.08) continue;
    const sector =
      high === r
        ? ((g - b) / chroma + 6) % 6
        : high === g
          ? (b - r) / chroma + 2
          : (r - g) / chroma + 4;
    const bin = Math.floor((sector / 6) * BINS) % BINS;
    weight[bin] = (weight[bin] ?? 0) + chroma;
  }
  const most = Math.max(...weight);
  if (count === 0 || most / count < 0.02) return undefined;
  const hue = ((weight.indexOf(most) + 0.5) * 360) / BINS;
  let lightness = 0.36;
  while (luminance(hsl(hue, 0.62, lightness)) > ROOM_LIGHT) lightness -= 0.01;
  const hex = hsl(hue, 0.62, lightness).map((part) =>
    Math.floor(part * 255)
      .toString(16)
      .padStart(2, '0'),
  );
  return `#${hex.join('')}`;
}

const SAMPLE = 24;
const known = new Map<string, Promise<string | undefined>>();

async function loadPicture(src: string): Promise<CanvasImageSource> {
  const picture = new Image();
  picture.src = src;
  await picture.decode();
  return picture;
}

/** A frame of the clip just after it opens; many clips open on an empty one. */
function loadFrame(src: string): Promise<CanvasImageSource> {
  return new Promise((resolve, reject) => {
    const clip = document.createElement('video');
    clip.muted = true;
    clip.preload = 'metadata';
    clip.addEventListener('loadedmetadata', () => {
      clip.currentTime = Math.min(1, clip.duration / 2);
    });
    clip.addEventListener('seeked', () => {
      resolve(clip);
    });
    clip.addEventListener('error', () => {
      reject(new Error('The clip could not be read'));
    });
    clip.src = src;
  });
}

/** The work that lights a room: one of this site's pictures, or a clip. */
export interface Light {
  readonly src: string;
  readonly kind: 'image' | 'video';
}

/** Reads each piece of work once; one that cannot be read leaves the room as it is. */
export function readRoom({ src, kind }: Light): Promise<string | undefined> {
  const before = known.get(src);
  if (before !== undefined) return before;
  const reading = (async () => {
    try {
      const source = await (kind === 'video' ? loadFrame(src) : loadPicture(src));
      const canvas = document.createElement('canvas');
      canvas.width = SAMPLE;
      canvas.height = SAMPLE;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (context === null) return undefined;
      context.drawImage(source, 0, 0, SAMPLE, SAMPLE);
      const { data } = context.getImageData(0, 0, SAMPLE, SAMPLE);
      // Let go of the clip: the page plays its own copy.
      if (source instanceof HTMLVideoElement) {
        source.removeAttribute('src');
        source.load();
      }
      return roomColour(data);
    } catch {
      known.delete(src);
      return undefined;
    }
  })();
  known.set(src, reading);
  return reading;
}
