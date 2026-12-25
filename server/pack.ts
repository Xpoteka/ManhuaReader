/**
 * Binary Chapter-Pack container ("MRPK" v1) for 1-RTT burst downloads and Range-resumable offline/ring-buffer
 * transfers (docs/resilient-reading-paper.md §7.2).
 *
 * Wire layout (all integers little-endian):
 *   Header (16 bytes):
 *     0..3   magic      "MRPK"
 *     4..5   version    1 (uint16)
 *     6..7   count      N items (uint16)
 *     8..11  flags      0 (uint32)
 *     12..15 totalBytes full pack byte length (uint32)
 *   Table (N * 16 bytes):
 *     +0  pageIndex   uint16
 *     +2  sliceIndex  uint16 (0xffff = whole page)
 *     +4  codec       uint16 (0=jpeg, 1=png, 2=webp, 3=avif, 4=jxl, 5=gif, 6=other)
 *     +6  flags       uint16 (0)
 *     +8  offset      uint32 (byte offset from start of pack)
 *     +12 length      uint32 (payload length in bytes)
 *   Payloads:
 *     Concatenated image bytes for items 0..N-1 in reading order.
 */

export const PACK_MAGIC = 'MRPK';
export const PACK_VERSION = 1;
export const PACK_HEADER_BYTES = 16;
export const PACK_ENTRY_BYTES = 16;
export const WHOLE_PAGE_SLICE = 0xffff;

export const CODEC_IDS = {
  'image/jpeg': 0,
  'image/png': 1,
  'image/webp': 2,
  'image/avif': 3,
  'image/jxl': 4,
  'image/gif': 5,
} as const;

const ID_TO_MIME: Record<number, string> = {
  0: 'image/jpeg',
  1: 'image/png',
  2: 'image/webp',
  3: 'image/avif',
  4: 'image/jxl',
  5: 'image/gif',
};

export function mimeToCodec(mime: string): number {
  return (CODEC_IDS as Record<string, number>)[mime.toLowerCase()] ?? 6;
}

export function codecToMime(code: number): string {
  return ID_TO_MIME[code] ?? 'application/octet-stream';
}

export type PackItemInput = {
  pageIndex: number;
  sliceIndex?: number;
  mime: string;
  data: Uint8Array;
};

export type PackEntry = {
  pageIndex: number;
  sliceIndex: number;
  mime: string;
  offset: number;
  length: number;
};

/** Encodes the 16-byte header + N*16-byte entry table for an MRPK v1 pack (used by streaming writers). */
export function buildPackHeader(entries: readonly PackEntry[], totalBytes: number): Buffer {
  const headerAndTable = PACK_HEADER_BYTES + entries.length * PACK_ENTRY_BYTES;
  const out = Buffer.allocUnsafe(headerAndTable);
  out.write(PACK_MAGIC, 0, 'latin1');
  out.writeUInt16LE(PACK_VERSION, 4);
  out.writeUInt16LE(entries.length, 6);
  out.writeUInt32LE(0, 8);
  out.writeUInt32LE(totalBytes, 12);
  for (let i = 0; i < entries.length; i++) {
    const it = entries[i];
    const row = PACK_HEADER_BYTES + i * PACK_ENTRY_BYTES;
    out.writeUInt16LE(it.pageIndex, row);
    out.writeUInt16LE(it.sliceIndex, row + 2);
    out.writeUInt16LE(mimeToCodec(it.mime), row + 4);
    out.writeUInt16LE(0, row + 6);
    out.writeUInt32LE(it.offset, row + 8);
    out.writeUInt32LE(it.length, row + 12);
  }
  return out;
}

/** Encodes `items` into one contiguous MRPK v1 Buffer. */
export function buildPack(items: readonly PackItemInput[]): Buffer {
  const count = items.length;
  const headerAndTable = PACK_HEADER_BYTES + count * PACK_ENTRY_BYTES;
  let total = headerAndTable;
  for (const it of items) total += it.data.byteLength;

  const entries: PackEntry[] = [];
  let dataOffset = headerAndTable;
  for (const it of items) {
    entries.push({ pageIndex: it.pageIndex, sliceIndex: it.sliceIndex ?? WHOLE_PAGE_SLICE, mime: it.mime, offset: dataOffset, length: it.data.byteLength });
    dataOffset += it.data.byteLength;
  }
  const out = Buffer.allocUnsafe(total);
  buildPackHeader(entries, total).copy(out, 0);
  for (let i = 0; i < items.length; i++) out.set(items[i].data, entries[i].offset);
  return out;
}

/** Parses the header and table of an MRPK buffer (or prefix). Returns null if header/table is incomplete. */
export function parsePackHeader(buf: Uint8Array): { totalBytes: number; entries: PackEntry[] } | null {
  if (buf.byteLength < PACK_HEADER_BYTES) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf[0] !== 0x4d || buf[1] !== 0x52 || buf[2] !== 0x50 || buf[3] !== 0x4b) {
    throw new Error('Not an MRPK chapter pack');
  }
  const version = view.getUint16(4, true);
  if (version !== PACK_VERSION) throw new Error(`Unsupported MRPK version ${version}`);
  const count = view.getUint16(6, true);
  const totalBytes = view.getUint32(12, true);
  const tableEnd = PACK_HEADER_BYTES + count * PACK_ENTRY_BYTES;
  if (buf.byteLength < tableEnd) return null;

  const entries: PackEntry[] = [];
  for (let i = 0; i < count; i++) {
    const row = PACK_HEADER_BYTES + i * PACK_ENTRY_BYTES;
    entries.push({
      pageIndex: view.getUint16(row, true),
      sliceIndex: view.getUint16(row + 2, true),
      mime: codecToMime(view.getUint16(row + 4, true)),
      offset: view.getUint32(row + 8, true),
      length: view.getUint32(row + 12, true),
    });
  }
  return { totalBytes, entries };
}
