import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  box,
  jpeg,
  largeBox,
  mp4,
  mvhd,
  png,
  segment,
  sourceOf,
  tkhd,
  u16,
  u32,
} from '../../test/media-files.js';
import { probeMedia } from './media-probe.js';

const probe = (bytes: Buffer) => probeMedia(sourceOf(bytes));
const ftyp = box('ftyp', Buffer.from('isom'), u32(0));
const movie = (...inside: Buffer[]) => Buffer.concat([ftyp, box('moov', ...inside)]);

describe('probeMedia', () => {
  it('reads a PNG and a JPEG', async () => {
    expect(await probe(png(1080, 1350))).toEqual({
      kind: 'image',
      mimeType: 'image/png',
      width: 1080,
      height: 1350,
      durationMs: null,
      hasSound: null,
    });
    expect(await probe(jpeg(1080, 1920))).toEqual({
      kind: 'image',
      mimeType: 'image/jpeg',
      width: 1080,
      height: 1920,
      durationMs: null,
      hasSound: null,
    });
    // Progressive JPEGs use another frame marker.
    expect(await probe(jpeg(640, 480, 'x', 0xc2))).toMatchObject({ width: 640, height: 480 });
  });

  it('reads an MP4 and a MOV, whatever the header version', async () => {
    expect(await probe(mp4())).toEqual({
      kind: 'video',
      mimeType: 'video/mp4',
      width: 1080,
      height: 1920,
      durationMs: 15_000,
      hasSound: false,
    });
    expect(await probe(mp4({ brand: 'qt  ', version: 1, durationMs: 4_200 }))).toMatchObject({
      mimeType: 'video/quicktime',
      durationMs: 4_200,
    });
  });

  it('hears whether a video carries a sound track', async () => {
    expect(await probe(mp4({ sound: true }))).toMatchObject({ hasSound: true, width: 1080 });
    const track = (...media: Buffer[]) =>
      movie(mvhd(1_000), box('trak', tkhd(9, 9), box('mdia', ...media)));
    // A track without a readable handler is not a sound track.
    expect(await probe(track())).toMatchObject({ hasSound: false });
    expect(await probe(track(box('hdlr', u32(0))))).toMatchObject({ hasSound: false });
  });

  it('swaps the sides of a video a phone stored on its side', async () => {
    expect(await probe(mp4({ width: 1920, height: 1080, rotated: true }))).toMatchObject({
      width: 1080,
      height: 1920,
    });
  });

  it('accepts a last box that runs to the end of the file', async () => {
    const open = Buffer.concat([u32(0), Buffer.from('mdat'), Buffer.from('frames')]);
    const bytes = Buffer.concat([ftyp, box('moov', mvhd(1_000), box('trak', tkhd(10, 20))), open]);
    expect(await probe(bytes)).toMatchObject({ width: 10, height: 20 });
  });

  it.each([
    ['nothing', Buffer.alloc(0)],
    ['text', Buffer.from('<html>not a picture</html>')],
    ['a PNG cut short', png(10, 10).subarray(0, 20)],
    ['a PNG without its header', Buffer.concat([png(1, 1).subarray(0, 12), Buffer.alloc(12)])],
    ['a PNG of no size', png(0, 10)],
    ['a JPEG that loses its markers', Buffer.concat([jpeg(1, 1).subarray(0, 2), Buffer.alloc(20)])],
    ['a JPEG of no size', jpeg(0, 10)],
    ['a JPEG cut inside its frame header', jpeg(10, 10).subarray(0, 18)],
    ['a JPEG that ends early', jpeg(10, 10).subarray(0, 13)],
    [
      'a JPEG whose picture starts before its size',
      Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xda, Buffer.alloc(12))]),
    ],
    [
      'a JPEG with an impossible segment',
      Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), u16(1), Buffer.alloc(12)]),
    ],
    ['a JPEG of fill bytes', Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(3_000, 0xff)])],
    ['a video without a movie box', Buffer.concat([ftyp, box('mdat', Buffer.alloc(8))])],
    ['a movie without a header', movie(box('trak', tkhd(10, 10)))],
    ['a movie without a picture', movie(mvhd(1_000), box('trak', tkhd(0, 0)))],
    ['a track without a header', movie(mvhd(1_000), box('trak', box('mdia')))],
    ['a track header cut short', movie(mvhd(1_000), box('trak', box('tkhd', Buffer.alloc(20))))],
    ['a movie with no length', movie(mvhd(0), box('trak', tkhd(10, 10)))],
    ['a movie with no time scale', movie(mvhd(1_000, 0, 0), box('trak', tkhd(10, 10)))],
    ['the same in version 1', movie(mvhd(1_000, 1, 0), box('trak', tkhd(10, 10)))],
    ['an unknown movie header', movie(box('mvhd', Buffer.from([7]), Buffer.alloc(40)))],
    ['a box larger than the file', Buffer.concat([ftyp, u32(9_999), Buffer.from('moov')])],
    ['a box smaller than its header', Buffer.concat([ftyp, u32(4), Buffer.from('moov')])],
    ['a large box cut short', Buffer.concat([ftyp, largeBox('moov').subarray(0, 10)])],
    ['broken boxes in the movie', movie(Buffer.concat([u32(2), Buffer.from('mvhd')]))],
    ['thousands of empty boxes', Buffer.concat([ftyp, ...Array<Buffer>(2_100).fill(box('free'))])],
  ])('refuses %s', async (_name, bytes) => {
    expect(await probe(bytes)).toBeUndefined();
  });

  it('never throws and never reads for ever, whatever the bytes', async () => {
    const starts = [png(1, 1).subarray(0, 8), jpeg(1, 1).subarray(0, 2), ftyp, Buffer.alloc(0)];
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...starts),
        fc.uint8Array({ maxLength: 300 }),
        async (start, rest) => {
          const facts = await probe(Buffer.concat([start, rest]));
          // A number that is not positive would reach the database as a fact.
          expect(facts === undefined || (facts.width > 0 && facts.height > 0)).toBe(true);
        },
      ),
    );
  });
});
