/**
 * A small ZIP reader for CBZ files: the list of entries from the central directory, and one entry's
 * bytes, read straight from the file without unpacking the rest. Stored and deflated entries, ZIP64
 * sizes and offsets. Node built-ins only (zlib).
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

export type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  /** Where the entry's local header starts. */
  offset: number;
  crc: number;
};

export class ZipError extends Error {}

const EOCD = 0x06054b50;
const EOCD64_LOCATOR = 0x07064b50;
const EOCD64 = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

function readAt(fd: number, position: number, length: number): Buffer {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const n = readSync(fd, buf, done, length - done, position + done);
    if (n <= 0) break;
    done += n;
  }
  return done === length ? buf : buf.subarray(0, done);
}

function num64(buf: Buffer, at: number): number {
  const v = buf.readBigUInt64LE(at);
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new ZipError('ZIP entry too large');
  return Number(v);
}

/** Every entry of the ZIP file open as `fd`. */
export function listEntries(fd: number): ZipEntry[] {
  const size = fstatSync(fd).size;
  if (size < 22) throw new ZipError('Not a ZIP file');
  const tailLen = Math.min(size, 22 + 65_535 + 20);
  const tail = readAt(fd, size - tailLen, tailLen);
  let at = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === EOCD) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new ZipError('Not a ZIP file (no end of central directory)');
  let count = tail.readUInt16LE(at + 10);
  let cdSize = tail.readUInt32LE(at + 12);
  let cdOffset = tail.readUInt32LE(at + 16);
  if ((count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) && at >= 20 && tail.readUInt32LE(at - 20) === EOCD64_LOCATOR) {
    const eocd64At = num64(tail, at - 20 + 8);
    const e = readAt(fd, eocd64At, 56);
    if (e.readUInt32LE(0) !== EOCD64) throw new ZipError('Broken ZIP64 directory');
    count = num64(e, 32);
    cdSize = num64(e, 40);
    cdOffset = num64(e, 48);
  }
  if (cdOffset + cdSize > size) throw new ZipError('Broken ZIP directory');
  const cd = readAt(fd, cdOffset, cdSize);
  const out: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count && p + 46 <= cd.length; i++) {
    if (cd.readUInt32LE(p) !== CENTRAL) throw new ZipError('Broken ZIP directory entry');
    const flags = cd.readUInt16LE(p + 8);
    const method = cd.readUInt16LE(p + 10);
    const crc = cd.readUInt32LE(p + 16);
    let compressedSize = cd.readUInt32LE(p + 20);
    let uncompressed = cd.readUInt32LE(p + 24);
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    let offset = cd.readUInt32LE(p + 42);
    const nameBuf = cd.subarray(p + 46, p + 46 + nameLen);
    const name = flags & 0x800 ? nameBuf.toString('utf8') : nameBuf.toString('latin1');
    // ZIP64 extra field: the values that are 0xffffffff above, in this order.
    let e = p + 46 + nameLen;
    const end = e + extraLen;
    while (e + 4 <= end) {
      const id = cd.readUInt16LE(e);
      const len = cd.readUInt16LE(e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (uncompressed === 0xffffffff) {
          uncompressed = num64(cd, q);
          q += 8;
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = num64(cd, q);
          q += 8;
        }
        if (offset === 0xffffffff) offset = num64(cd, q);
      }
      e += 4 + len;
    }
    if (!name.endsWith('/')) out.push({ name, method, compressedSize, size: uncompressed, offset, crc });
    p = end + commentLen;
  }
  return out;
}

/** The bytes of one entry. `limit`: read at most this many compressed bytes (for image headers). */
export function readEntry(fd: number, entry: ZipEntry, limit?: number): Buffer {
  const local = readAt(fd, entry.offset, 30);
  if (local.length < 30 || local.readUInt32LE(0) !== LOCAL) throw new ZipError(`Broken ZIP entry ${entry.name}`);
  const start = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  if (entry.method === 0) return readAt(fd, start, limit ? Math.min(limit, entry.size) : entry.size);
  if (entry.method === 8) {
    const raw = readAt(fd, start, limit ? Math.min(limit, entry.compressedSize) : entry.compressedSize);
    if (limit && limit < entry.compressedSize) {
      // A head of the stream: inflate what we have, ignoring the missing end.
      try {
        return inflateRawSync(raw, { finishFlush: 2 /* Z_SYNC_FLUSH */ });
      } catch {
        return Buffer.alloc(0);
      }
    }
    return inflateRawSync(raw);
  }
  throw new ZipError(`Unsupported compression in ${entry.name}`);
}

/** Opens a ZIP file, calls `fn` with its fd and entries, and closes it. */
export function withZip<T>(path: string, fn: (fd: number, entries: ZipEntry[]) => T): T {
  const fd = openSync(path, 'r');
  try {
    return fn(fd, listEntries(fd));
  } finally {
    closeSync(fd);
  }
}
