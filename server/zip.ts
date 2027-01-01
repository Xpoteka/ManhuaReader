/**
 * A small ZIP reader for CBZ files: the list of entries from the central directory, and one entry's
 * bytes, read straight from the file without unpacking the rest. Stored and deflated entries, ZIP64
 * sizes and offsets. Node built-ins only (zlib).
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { promisify } from 'node:util';
import { inflateRaw, inflateRawSync } from 'node:zlib';

const inflateRawAsync = promisify(inflateRaw);

/**
 * The most one entry may unpack to (1.34.0). A page is a few megabytes at most; a file that claims, or
 * inflates to, more is refused instead of filling the server's memory (a "zip bomb").
 */
export const MAX_ENTRY_BYTES = { value: 64 * 1024 * 1024 };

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

function findEocd(tail: Buffer): number {
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === EOCD) return i;
  }
  return -1;
}

function parseCentralDirectory(cd: Buffer, count: number, size: number): ZipEntry[] {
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
    // an entry whose bytes would lie past the end of the file is broken (or lies): left out
    if (!name.endsWith('/') && offset + 30 + compressedSize <= size) out.push({ name, method, compressedSize, size: uncompressed, offset, crc });
    p = end + commentLen;
  }
  return out;
}

/** Every entry of the ZIP file open as `fd`. */
export function listEntries(fd: number): ZipEntry[] {
  const size = fstatSync(fd).size;
  if (size < 22) throw new ZipError('Not a ZIP file');
  const tailLen = Math.min(size, 22 + 65_535 + 20);
  const tail = readAt(fd, size - tailLen, tailLen);
  const at = findEocd(tail);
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
  return parseCentralDirectory(cd, count, size);
}

/** Every entry of the ZIP file open as `fh`, read off the event loop (1.52.2). */
export async function listEntriesAsync(fh: FileHandle): Promise<ZipEntry[]> {
  const size = (await fh.stat()).size;
  if (size < 22) throw new ZipError('Not a ZIP file');
  const tailLen = Math.min(size, 22 + 65_535 + 20);
  const tail = await readAtAsync(fh, size - tailLen, tailLen);
  const at = findEocd(tail);
  if (at < 0) throw new ZipError('Not a ZIP file (no end of central directory)');
  let count = tail.readUInt16LE(at + 10);
  let cdSize = tail.readUInt32LE(at + 12);
  let cdOffset = tail.readUInt32LE(at + 16);
  if ((count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) && at >= 20 && tail.readUInt32LE(at - 20) === EOCD64_LOCATOR) {
    const eocd64At = num64(tail, at - 20 + 8);
    const e = await readAtAsync(fh, eocd64At, 56);
    if (e.readUInt32LE(0) !== EOCD64) throw new ZipError('Broken ZIP64 directory');
    count = num64(e, 32);
    cdSize = num64(e, 40);
    cdOffset = num64(e, 48);
  }
  if (cdOffset + cdSize > size) throw new ZipError('Broken ZIP directory');
  const cd = await readAtAsync(fh, cdOffset, cdSize);
  return parseCentralDirectory(cd, count, size);
}

/** Where an entry's bytes start, after its local header; throws when the header is broken or the entry too big. */
function dataStart(local: Buffer, entry: ZipEntry, max: number): number {
  if (local.length < 30 || local.readUInt32LE(0) !== LOCAL) throw new ZipError(`Broken ZIP entry ${entry.name}`);
  if (entry.method !== 0 && entry.method !== 8) throw new ZipError(`Unsupported compression in ${entry.name}`);
  if (entry.size > max || entry.compressedSize > max) throw new ZipError(`ZIP entry ${entry.name} is too big`);
  return entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
}

/** Inflates at most `max` bytes; more is a broken or hostile entry. */
function inflateCapped(raw: Buffer, entry: ZipEntry, max: number): Buffer {
  try {
    return inflateRawSync(raw, { maxOutputLength: max });
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new ZipError(`ZIP entry ${entry.name} is too big`);
    throw e;
  }
}

/**
 * The bytes of one entry. `limit`: read at most this many compressed bytes (for image headers). An
 * entry that is, or unpacks to, more than MAX_ENTRY_BYTES throws a ZipError.
 */
export function readEntry(fd: number, entry: ZipEntry, limit?: number): Buffer {
  const max = MAX_ENTRY_BYTES.value;
  const start = dataStart(readAt(fd, entry.offset, 30), entry, max);
  if (entry.method === 0) return readAt(fd, start, limit ? Math.min(limit, entry.size) : entry.size);
  const raw = readAt(fd, start, limit ? Math.min(limit, entry.compressedSize) : entry.compressedSize);
  if (limit && limit < entry.compressedSize) {
    // A head of the stream: inflate what we have, ignoring the missing end.
    try {
      return inflateRawSync(raw, { finishFlush: 2 /* Z_SYNC_FLUSH */, maxOutputLength: max });
    } catch {
      return Buffer.alloc(0);
    }
  }
  return inflateCapped(raw, entry, max);
}

async function readAtAsync(fh: FileHandle, position: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await fh.read(buf, done, length - done, position + done);
    if (bytesRead <= 0) break;
    done += bytesRead;
  }
  return done === length ? buf : buf.subarray(0, done);
}

/** One entry's bytes from an already-open ZIP handle, read and unpacked off the event loop (1.52.2). */
export async function readFromZipAsync(fh: FileHandle, entry: ZipEntry): Promise<Buffer> {
  const max = MAX_ENTRY_BYTES.value;
  const start = dataStart(await readAtAsync(fh, entry.offset, 30), entry, max);
  if (entry.method === 0) return await readAtAsync(fh, start, entry.size);
  const raw = await readAtAsync(fh, start, entry.compressedSize);
  try {
    return await inflateRawAsync(raw, { maxOutputLength: max });
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new ZipError(`ZIP entry ${entry.name} is too big`);
    throw e;
  }
}

/**
 * One entry's bytes, read and unpacked without holding the server up (pages: 1.34.0). The entry comes
 * from listEntries() of the same file.
 */
export async function readEntryAsync(path: string, entry: ZipEntry): Promise<Buffer> {
  const fh = await open(path, 'r');
  try {
    return await readFromZipAsync(fh, entry);
  } finally {
    await fh.close();
  }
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

/** Opens a ZIP file off the event loop, calls `fn` with its handle and entries, and closes it (1.52.2). */
export async function withZipAsync<T>(path: string, fn: (fh: FileHandle, entries: ZipEntry[]) => Promise<T> | T): Promise<T> {
  const fh = await open(path, 'r');
  try {
    return await fn(fh, await listEntriesAsync(fh));
  } finally {
    await fh.close();
  }
}
