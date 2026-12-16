/** Small, valid-enough media files built byte by byte, so tests need no binary fixtures. */
import type { ByteSource } from '../src/domain/media-probe.js';

export const u16 = (value: number) => {
  const buffer = Buffer.alloc(2);
  buffer.writeUInt16BE(value);
  return buffer;
};
export const u32 = (value: number) => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value);
  return buffer;
};
const u64 = (value: number) => {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(value));
  return buffer;
};

export function png(width: number, height: number, filler = ''): Buffer {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    u32(13),
    Buffer.from('IHDR'),
    u32(width),
    u32(height),
    Buffer.from(filler),
  ]);
}

export const segment = (marker: number, body: Buffer) =>
  Buffer.concat([Buffer.from([0xff, marker]), u16(body.length + 2), body]);

export function jpeg(width: number, height: number, filler = 'x', marker = 0xc0): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from(`JFIF${filler}`)),
    // A fill byte is allowed before any marker.
    Buffer.from([0xff]),
    segment(marker, Buffer.concat([Buffer.from([8]), u16(height), u16(width), Buffer.alloc(10)])),
  ]);
}

export const box = (type: string, ...content: Buffer[]) => {
  const body = Buffer.concat(content);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]);
};
/** The same box with a 64-bit size. */
export const largeBox = (type: string, ...content: Buffer[]) => {
  const body = Buffer.concat(content);
  return Buffer.concat([u32(1), Buffer.from(type, 'latin1'), u64(body.length + 16), body]);
};

export const mvhd = (durationMs: number, version: 0 | 1 = 0, scale = 1_000) =>
  version === 0
    ? box('mvhd', u32(0), u32(0), u32(0), u32(scale), u32(durationMs))
    : box('mvhd', Buffer.from([1, 0, 0, 0]), u64(0), u64(0), u32(scale), u64(durationMs));

export function tkhd(width: number, height: number, rotated = false, version: 0 | 1 = 0): Buffer {
  const matrix = Buffer.alloc(36);
  if (rotated) matrix.writeInt32BE(65_536, 4);
  else matrix.writeInt32BE(65_536, 0);
  return box(
    'tkhd',
    Buffer.from([version, 0, 0, 0]),
    Buffer.alloc(version === 0 ? 36 : 48),
    matrix,
    u32(width * 65_536),
    u32(height * 65_536),
  );
}

export function mp4(
  options: {
    brand?: string;
    width?: number;
    height?: number;
    durationMs?: number;
    rotated?: boolean;
    version?: 0 | 1;
    filler?: string;
    sound?: boolean;
  } = {},
): Buffer {
  const { brand = 'isom', width = 1080, height = 1920, durationMs = 15_000 } = options;
  const version = options.version ?? 0;
  return Buffer.concat([
    box('ftyp', Buffer.from(brand, 'latin1'), u32(0)),
    largeBox('free', Buffer.from(options.filler ?? 'x')),
    box(
      'moov',
      mvhd(durationMs, version),
      // A sound track comes first and has no size.
      ...(options.sound === true
        ? [
            box(
              'trak',
              tkhd(0, 0),
              box('mdia', box('hdlr', u32(0), u32(0), Buffer.from('soun', 'latin1'))),
            ),
          ]
        : []),
      box('trak', tkhd(width, height, options.rotated, version)),
    ),
  ]);
}

export const sourceOf = (bytes: Buffer): ByteSource => ({
  size: bytes.length,
  read: (offset, length) => Promise.resolve(bytes.subarray(offset, offset + length)),
});

export async function* chunks(bytes: Buffer, size = 7): AsyncGenerator<Uint8Array> {
  for (let offset = 0; offset < bytes.length; offset += size) {
    yield await Promise.resolve(bytes.subarray(offset, offset + size));
  }
}

export async function collect(body: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const part of body) parts.push(part);
  return Buffer.concat(parts);
}
