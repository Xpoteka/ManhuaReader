import { describe, expect, it } from 'vitest';

import { downloadChapterPack, PACK_ENTRY_BYTES, PACK_HEADER_BYTES, parsePackHeader, WHOLE_PAGE_SLICE } from './pack';

function makePack(items: { pageIndex: number; mimeCode: number; bytes: Uint8Array }[]): Uint8Array {
  const headerAndTable = PACK_HEADER_BYTES + items.length * PACK_ENTRY_BYTES;
  const total = headerAndTable + items.reduce((s, it) => s + it.bytes.byteLength, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set([0x4d, 0x52, 0x50, 0x4b], 0); // MRPK
  view.setUint16(4, 1, true);
  view.setUint16(6, items.length, true);
  view.setUint32(12, total, true);
  let off = headerAndTable;
  items.forEach((it, i) => {
    const r = PACK_HEADER_BYTES + i * PACK_ENTRY_BYTES;
    view.setUint16(r, it.pageIndex, true);
    view.setUint16(r + 2, WHOLE_PAGE_SLICE, true);
    view.setUint16(r + 4, it.mimeCode, true);
    view.setUint32(r + 8, off, true);
    view.setUint32(r + 12, it.bytes.byteLength, true);
    out.set(it.bytes, off);
    off += it.bytes.byteLength;
  });
  return out;
}

describe('MRPK client chapter pack downloader', () => {
  it('parses headers, emits pages mid-stream, and resumes seamlessly via HTTP Range after mid-transfer drop', async () => {
    const p0 = new Uint8Array([10, 20, 30, 40, 50, 60]);
    const p1 = new Uint8Array([70, 80, 90, 100]);
    const full = makePack([
      { pageIndex: 0, mimeCode: 2, bytes: p0 },
      { pageIndex: 1, mimeCode: 3, bytes: p1 },
    ]);
    const header = parsePackHeader(full)!;
    expect(header.entries.map((e) => e.mime)).toEqual(['image/webp', 'image/avif']);

    const split = header.entries[0].offset + p0.byteLength + 1; // cuts right inside page 1!
    const seenRanges: (string | undefined)[] = [];
    const fetchImpl = async (_url: string, init?: RequestInit): Promise<Response> => {
      const range = (init?.headers as Record<string, string>)?.Range;
      seenRanges.push(range);
      if (!range) {
        // First call streams up to `split`, then simulates abrupt tunnel disconnect on next pull
        let sent = false;
        const stream = new ReadableStream<Uint8Array>({
          pull(ctrl) {
            if (!sent) {
              sent = true;
              ctrl.enqueue(full.subarray(0, split));
            } else {
              ctrl.error(new Error('tunnel lost'));
            }
          },
        });
        return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/x-manhua-pack' } });
      }
      const start = Number(range.replace(/^bytes=(\d+)-$/, '$1'));
      return new Response(full.slice(start), { status: 206, headers: { 'Content-Type': 'application/x-manhua-pack' } });
    };

    const got: { page: number; data: number[] }[] = [];
    const res = await downloadChapterPack(
      'http://nas/api/chapters/7/pack',
      {},
      (entry, bytes) => {
        got.push({ page: entry.pageIndex, data: [...bytes] });
      },
      { fetchImpl, retryDelayMs: 1 },
    );

    expect(res).toEqual({ count: 2, bytes: full.byteLength });
    expect(seenRanges).toEqual([undefined, `bytes=${split}-`]);
    expect(got).toEqual([
      { page: 0, data: [...p0] },
      { page: 1, data: [...p1] },
    ]);
  });

  it('returns null on 404 so older servers fall back gracefully to per-page downloads', async () => {
    const res = await downloadChapterPack(
      'http://nas/api/chapters/7/pack',
      {},
      () => {},
      { fetchImpl: async () => new Response('not found', { status: 404 }) },
    );
    expect(res).toBeNull();
  });
});
