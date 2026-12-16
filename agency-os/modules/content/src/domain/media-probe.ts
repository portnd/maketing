/**
 * Reads what a media file really is from its own bytes (ADR 0053 §2): the type, the pixel size
 * and, for video, the duration. The caller's file name and Content-Type are never trusted. Pure:
 * the file is reached through a {@link ByteSource}, so a 200 MB video is never held in memory.
 */

export interface ByteSource {
  readonly size: number;
  /** The bytes in [offset, offset + length), shorter when the file ends first. */
  read(offset: number, length: number): Promise<Buffer>;
}

export type MediaMimeType = 'image/jpeg' | 'image/png' | 'video/mp4' | 'video/quicktime';

export interface MediaFacts {
  readonly kind: 'image' | 'video';
  readonly mimeType: MediaMimeType;
  readonly width: number;
  readonly height: number;
  /** Null for an image. */
  readonly durationMs: number | null;
  /** Whether a video carries a sound track. Null for an image, or when nothing recorded it. */
  readonly hasSound: boolean | null;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Segments and boxes looked at before giving up, so a crafted file cannot keep us busy. */
const MAX_STEPS = 2_000;

const positive = (...values: readonly number[]): boolean =>
  values.every((value) => Number.isSafeInteger(value) && value > 0);

async function probePng(source: ByteSource): Promise<MediaFacts | undefined> {
  const header = await source.read(0, 24);
  if (header.length < 24 || header.toString('latin1', 12, 16) !== 'IHDR') return undefined;
  const width = header.readUInt32BE(16);
  const height = header.readUInt32BE(20);
  return positive(width, height)
    ? { kind: 'image', mimeType: 'image/png', width, height, durationMs: null, hasSound: null }
    : undefined;
}

/** SOF0–SOF15 hold the frame size; C4 (tables), C8 (reserved) and CC (tables) share the range. */
const isFrameHeader = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

async function probeJpeg(source: ByteSource): Promise<MediaFacts | undefined> {
  let offset = 2;
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const head = await source.read(offset, 9);
    if (head.length < 4 || head[0] !== 0xff) return undefined;
    const marker = head.readUInt8(1);
    if (marker === 0xff) {
      // A fill byte before the marker.
      offset += 1;
      continue;
    }
    if (isFrameHeader(marker)) {
      if (head.length < 9) return undefined;
      const height = head.readUInt16BE(5);
      const width = head.readUInt16BE(7);
      return positive(width, height)
        ? { kind: 'image', mimeType: 'image/jpeg', width, height, durationMs: null, hasSound: null }
        : undefined;
    }
    // Start of scan or end of image before any frame header: not a picture we can describe.
    if (marker === 0xda || marker === 0xd9) return undefined;
    const length = head.readUInt16BE(2);
    if (length < 2) return undefined;
    offset += 2 + length;
  }
  return undefined;
}

interface Box {
  readonly type: string;
  /** Where the box's content starts and ends in the file. */
  readonly start: number;
  readonly end: number;
}

/** The ISO base media boxes directly inside [start, end); undefined when they do not add up. */
async function boxesIn(
  source: ByteSource,
  start: number,
  end: number,
  budget: { steps: number },
): Promise<Box[] | undefined> {
  const boxes: Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    budget.steps += 1;
    if (budget.steps > MAX_STEPS) return undefined;
    const head = await source.read(offset, 16);
    if (head.length < 8) return undefined;
    let size = head.readUInt32BE(0);
    let headerSize = 8;
    if (size === 1) {
      if (head.length < 16) return undefined;
      size = Number(head.readBigUInt64BE(8));
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (!Number.isSafeInteger(size) || size < headerSize || offset + size > end) return undefined;
    boxes.push({
      type: head.toString('latin1', 4, 8),
      start: offset + headerSize,
      end: offset + size,
    });
    offset += size;
  }
  return boxes;
}

/** Duration in milliseconds from a movie header (`mvhd`), version 0 or 1. */
async function movieDuration(source: ByteSource, box: Box): Promise<number | undefined> {
  const body = await source.read(box.start, 32);
  const version = body[0];
  if (version === 0 && body.length >= 20) {
    const scale = body.readUInt32BE(12);
    return scale === 0 ? undefined : Math.round((body.readUInt32BE(16) * 1000) / scale);
  }
  if (version === 1 && body.length >= 32) {
    const scale = body.readUInt32BE(20);
    return scale === 0 ? undefined : Math.round((Number(body.readBigUInt64BE(24)) * 1000) / scale);
  }
  return undefined;
}

/**
 * Display size from a track header (`tkhd`): 16.16 fixed point at the end of the box. A phone
 * stores portrait video as landscape plus a quarter turn, so the matrix decides which is width.
 */
async function trackSize(
  source: ByteSource,
  box: Box,
): Promise<{ readonly width: number; readonly height: number } | undefined> {
  const version = (await source.read(box.start, 1))[0];
  const matrixAt = version === 1 ? 52 : 40;
  const body = await source.read(box.start, matrixAt + 44);
  if (body.length < matrixAt + 44) return undefined;
  const a = body.readInt32BE(matrixAt);
  const b = body.readInt32BE(matrixAt + 4);
  const width = Math.round(body.readUInt32BE(matrixAt + 36) / 65_536);
  const height = Math.round(body.readUInt32BE(matrixAt + 40) / 65_536);
  // Sound tracks have no size.
  if (!positive(width, height)) return undefined;
  return a === 0 && b !== 0 ? { width: height, height: width } : { width, height };
}

/** Whether a track's handler (`mdia`/`hdlr`) says it holds sound. */
async function isSoundTrack(
  source: ByteSource,
  track: readonly Box[],
  budget: { steps: number },
): Promise<boolean> {
  const mdia = track.find((box) => box.type === 'mdia');
  if (mdia === undefined) return false;
  const inside = await boxesIn(source, mdia.start, mdia.end, budget);
  const hdlr = inside?.find((box) => box.type === 'hdlr');
  if (hdlr === undefined) return false;
  return (await source.read(hdlr.start, 12)).toString('latin1', 8, 12) === 'soun';
}

async function probeVideo(source: ByteSource, brand: string): Promise<MediaFacts | undefined> {
  const budget = { steps: 0 };
  const top = await boxesIn(source, 0, source.size, budget);
  const moov = top?.find((box) => box.type === 'moov');
  if (moov === undefined) return undefined;
  const inside = await boxesIn(source, moov.start, moov.end, budget);
  const mvhd = inside?.find((box) => box.type === 'mvhd');
  if (inside === undefined || mvhd === undefined) return undefined;
  const durationMs = await movieDuration(source, mvhd);
  if (durationMs === undefined || !positive(durationMs)) return undefined;
  let size: { readonly width: number; readonly height: number } | undefined;
  let hasSound = false;
  for (const trak of inside.filter((box) => box.type === 'trak')) {
    const boxes = (await boxesIn(source, trak.start, trak.end, budget)) ?? [];
    hasSound ||= await isSoundTrack(source, boxes, budget);
    const tkhd = boxes.find((box) => box.type === 'tkhd');
    if (size === undefined && tkhd !== undefined) size = await trackSize(source, tkhd);
  }
  if (size === undefined) return undefined;
  return {
    kind: 'video',
    mimeType: brand === 'qt  ' ? 'video/quicktime' : 'video/mp4',
    ...size,
    durationMs,
    hasSound,
  };
}

/** What the file is, or undefined when it is not a JPEG, PNG, MP4 or MOV we can describe. */
export async function probeMedia(source: ByteSource): Promise<MediaFacts | undefined> {
  const head = await source.read(0, 12);
  if (head.length < 12) return undefined;
  if (head.subarray(0, 8).equals(PNG_SIGNATURE)) return probePng(source);
  if (head[0] === 0xff && head[1] === 0xd8) return probeJpeg(source);
  if (head.toString('latin1', 4, 8) === 'ftyp') {
    return probeVideo(source, head.toString('latin1', 8, 12));
  }
  return undefined;
}
