/**
 * Client-side MRPK v1 Chapter-Pack streaming parser and HTTP Range-resumable downloader
 * (docs/resilient-reading-paper.md §7.2).
 *
 * Downloads an entire compressed chapter in 1 HTTP request, parses each page payload progressively
 * as bytes arrive, and resumes from the exact received byte offset via `Range: bytes=<offset>-`
 * if a tunnel blackout drops the connection mid-stream.
 */
import { sleep } from '@/shared/lib/async';

export const PACK_HEADER_BYTES = 16;
export const PACK_ENTRY_BYTES = 16;
export const WHOLE_PAGE_SLICE = 0xffff;

const ID_TO_MIME: Record<number, string> = {
  0: 'image/jpeg',
  1: 'image/png',
  2: 'image/webp',
  3: 'image/avif',
  4: 'image/jxl',
  5: 'image/gif',
};

export type PackEntry = {
  pageIndex: number;
  sliceIndex: number;
  mime: string;
  offset: number;
  length: number;
};

export type ParsedPackHeader = { totalBytes: number; entries: PackEntry[] };

/** Parses an MRPK v1 header and entry table; returns null if `buf` does not yet hold the full table. */
export function parsePackHeader(buf: Uint8Array): ParsedPackHeader | null {
  if (buf.byteLength < PACK_HEADER_BYTES) return null;
  if (buf[0] !== 0x4d || buf[1] !== 0x52 || buf[2] !== 0x50 || buf[3] !== 0x4b) {
    throw new Error('Not an MRPK chapter pack');
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const version = view.getUint16(4, true);
  if (version !== 1) throw new Error(`Unsupported MRPK version ${version}`);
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
      mime: ID_TO_MIME[view.getUint16(row + 4, true)] ?? 'application/octet-stream',
      offset: view.getUint32(row + 8, true),
      length: view.getUint32(row + 12, true),
    });
  }
  return { totalBytes, entries };
}

function concatBytes(chunks: Uint8Array[], total: number): Uint8Array {
  if (chunks.length === 1 && chunks[0].byteLength === total) return chunks[0];
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Downloads an MRPK chapter pack with automatic HTTP `Range` resume on mid-stream drops and invokes
 * `onItem(entry, bytes)` as soon as each item's bytes are complete.
 *
 * Returns `{ count, bytes }` on success, or `null` when the server does not support `/pack` (404/405
 * or non-MRPK response) so callers fall back cleanly to per-page downloads.
 */
export async function downloadChapterPack(
  url: string,
  headers: Record<string, string>,
  onItem: (entry: PackEntry, data: Uint8Array, doneCount: number, totalCount: number) => void | Promise<void>,
  opts: { signal?: AbortSignal; fetchImpl?: FetchLike; maxResumes?: number; retryDelayMs?: number } = {},
): Promise<{ count: number; bytes: number } | null> {
  const fetchFn: FetchLike = opts.fetchImpl ?? ((u, init) => fetch(u, init));
  const maxResumes = opts.maxResumes ?? 3;
  const retryDelayMs = opts.retryDelayMs ?? 400;

  let chunks: Uint8Array[] = [];
  let received = 0;
  const state: { parsed: ParsedPackHeader | null } = { parsed: null };
  let emitted = 0;

  const emitReady = async () => {
    const merged = concatBytes(chunks, received);
    chunks = [merged];
    if (!state.parsed) {
      state.parsed = parsePackHeader(merged);
      if (!state.parsed) return;
    }
    const hdr = state.parsed;
    while (emitted < hdr.entries.length) {
      const e = hdr.entries[emitted];
      if (received < e.offset + e.length) break;
      const slice = merged.subarray(e.offset, e.offset + e.length);
      emitted++;
      await onItem(e, slice, emitted, hdr.entries.length);
    }
  };

  for (let attempt = 0; attempt <= maxResumes; attempt++) {
    if (opts.signal?.aborted) throw new Error('Cancelled');
    const reqHeaders: Record<string, string> = { ...headers };
    if (received > 0) reqHeaders.Range = `bytes=${received}-`;

    let res: Response;
    try {
      res = await fetchFn(url, { headers: reqHeaders, signal: opts.signal });
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      if (attempt >= maxResumes) throw e;
      await sleep(retryDelayMs * (attempt + 1), opts.signal);
      continue;
    }

    if (res.status === 404 || res.status === 405 || res.status === 501) return null;
    if (!res.ok) {
      if (attempt < maxResumes && (res.status === 502 || res.status === 503 || res.status === 504)) {
        await sleep(retryDelayMs * (attempt + 1), opts.signal);
        continue;
      }
      throw new Error(`Chapter pack answered ${res.status}`);
    }
    const ctype = (res.headers.get('content-type') ?? '').toLowerCase();
    if (ctype && !ctype.includes('manhua-pack') && !ctype.includes('octet-stream')) return null;

    // If server returned 200 instead of 206 on a resume attempt, restart cleanly from byte 0
    if (received > 0 && res.status === 200) {
      chunks = [];
      received = 0;
      state.parsed = null;
      emitted = 0;
    }

    try {
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength) {
            chunks.push(value);
            received += value.byteLength;
            await emitReady();
          }
        }
      } else {
        const full = new Uint8Array(await res.arrayBuffer());
        chunks.push(full);
        received += full.byteLength;
        await emitReady();
      }
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      if (attempt >= maxResumes) throw e;
      await sleep(retryDelayMs * (attempt + 1), opts.signal);
      continue;
    }

    if (state.parsed && received >= state.parsed.totalBytes && emitted >= state.parsed.entries.length) {
      return { count: state.parsed.entries.length, bytes: state.parsed.totalBytes };
    }
    if (attempt < maxResumes) {
      await sleep(retryDelayMs * (attempt + 1), opts.signal);
    }
  }

  throw new Error('Incomplete chapter pack download');
}
