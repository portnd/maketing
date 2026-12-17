import { crc32 } from 'node:zlib';
import type { ArchiveEntry, MediaArchiver } from '../application/media-ports.js';

/**
 * A ZIP file written by hand, with every entry stored as it is: images and video do not shrink.
 * Sizes and checksums stand in front of each file (no data descriptors), which every unpacker
 * reads, so each file is read once for its checksum and once to be sent. Plain ZIP reaches 4 GB
 * and 65,535 files; a set holds at most 30 files and well under 1 GB (modules/content media.ts).
 */

const LOCAL_BYTES = 30;
const CENTRAL_BYTES = 46;
const END_BYTES = 22;
const MAX_ARCHIVE_BYTES = 0xffff_ffff;
const VERSION = 20;
/** Names are UTF-8. */
const FLAGS = 0x0800;
/** 1 January 1980, the first date a ZIP can hold: the archive is the same each time. */
const DOS_DATE = 0x0021;

interface Placed {
  readonly name: Buffer;
  readonly size: number;
  readonly crc: number;
  readonly offset: number;
}

function localHeader({ name, size, crc }: Placed): Buffer {
  const header = Buffer.alloc(LOCAL_BYTES);
  header.writeUInt32LE(0x0403_4b50, 0);
  header.writeUInt16LE(VERSION, 4);
  header.writeUInt16LE(FLAGS, 6);
  header.writeUInt16LE(DOS_DATE, 12);
  header.writeUInt32LE(crc, 14);
  header.writeUInt32LE(size, 18);
  header.writeUInt32LE(size, 22);
  header.writeUInt16LE(name.length, 26);
  return Buffer.concat([header, name]);
}

function centralHeader({ name, size, crc, offset }: Placed): Buffer {
  const header = Buffer.alloc(CENTRAL_BYTES);
  header.writeUInt32LE(0x0201_4b50, 0);
  header.writeUInt16LE(VERSION, 4);
  header.writeUInt16LE(VERSION, 6);
  header.writeUInt16LE(FLAGS, 8);
  header.writeUInt16LE(DOS_DATE, 14);
  header.writeUInt32LE(crc, 16);
  header.writeUInt32LE(size, 20);
  header.writeUInt32LE(size, 24);
  header.writeUInt16LE(name.length, 28);
  header.writeUInt32LE(offset, 42);
  return Buffer.concat([header, name]);
}

function endRecord(count: number, centralBytes: number, centralOffset: number): Buffer {
  const record = Buffer.alloc(END_BYTES);
  record.writeUInt32LE(0x0605_4b50, 0);
  record.writeUInt16LE(count, 8);
  record.writeUInt16LE(count, 10);
  record.writeUInt32LE(centralBytes, 12);
  record.writeUInt32LE(centralOffset, 16);
  return record;
}

async function checksum(entry: ArchiveEntry): Promise<number> {
  let crc = 0;
  let size = 0;
  for await (const chunk of await entry.open()) {
    crc = crc32(chunk, crc);
    size += chunk.length;
  }
  // The length was promised to the reader before the first byte.
  if (size !== entry.byteSize) throw new Error(`Archive entry ${entry.name} changed its size`);
  return crc;
}

async function* write(entries: readonly ArchiveEntry[]): AsyncGenerator<Uint8Array> {
  const placed: Placed[] = [];
  let offset = 0;
  for (const entry of entries) {
    const file: Placed = {
      name: Buffer.from(entry.name, 'utf8'),
      size: entry.byteSize,
      crc: await checksum(entry),
      offset,
    };
    const header = localHeader(file);
    yield header;
    yield* await entry.open();
    placed.push(file);
    offset += header.length + file.size;
  }
  const central = Buffer.concat(placed.map(centralHeader));
  yield central;
  yield endRecord(placed.length, central.length, offset);
}

export function createZipArchiver(): MediaArchiver {
  return {
    archive(entries) {
      const byteSize = entries.reduce(
        (total, entry) =>
          total + LOCAL_BYTES + CENTRAL_BYTES + 2 * Buffer.byteLength(entry.name) + entry.byteSize,
        END_BYTES,
      );
      if (byteSize > MAX_ARCHIVE_BYTES) throw new Error('Too large for a ZIP file');
      return { byteSize, body: write(entries) };
    },
  };
}
