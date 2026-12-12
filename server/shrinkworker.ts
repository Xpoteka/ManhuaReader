/**
 * Makes smaller copies of pictures with wasm-vips, off the server's main thread (shrink.ts): a page of a
 * webtoon takes a few hundred milliseconds, and the server keeps answering everything else meanwhile.
 *
 * In: { id, data, width, quality, cover }. Out: { id, out } or { id, error }. At start: { ready } or { failed }.
 */
import { parentPort } from 'node:worker_threads';

type Img = { width: number; height: number; writeToBuffer(s: string, o?: Record<string, unknown>): Uint8Array; delete(): void };
type Vips = {
  Image: { thumbnailBuffer(d: Uint8Array, w: number, o?: Record<string, unknown>): Img; newFromBuffer(d: Uint8Array): Img };
  concurrency(n?: number): number;
  Cache: { max(n: number): void };
};
type Job = { id: number; data: Uint8Array; width: number; quality: number; cover?: boolean };

const port = parentPort!;

function make(vips: Vips, job: Job): Uint8Array {
  // as wide as asked at most (a tall strip stays as tall as it needs: the height doesn't limit it)
  let options: Record<string, unknown> = { height: 10_000_000, size: 'down' };
  if (job.cover) {
    // a cover taken from a webtoon's first page is a strip many times taller than wide: its top, as a cover
    const head = vips.Image.newFromBuffer(job.data);
    const tall = head.height > head.width * 1.8;
    head.delete();
    if (tall) options = { height: Math.round(job.width * 1.5), crop: 'low', size: 'down' };
  }
  const img = vips.Image.thumbnailBuffer(job.data, job.width, options);
  try {
    return img.writeToBuffer('.webp', { Q: job.quality, effort: 2, strip: true });
  } finally {
    img.delete();
  }
}

try {
  const mod = (await import('wasm-vips')) as unknown as { default: (o?: Record<string, unknown>) => Promise<Vips> };
  // no HEIF, JPEG XL or SVG modules: less memory, and those pictures go as they are
  const vips = await mod.default({ dynamicLibraries: [] });
  // two threads for one picture, nothing kept in memory between pictures: a NAS has other things to do
  vips.concurrency(2);
  vips.Cache.max(0);
  port.on('message', (job: Job) => {
    try {
      const out = make(vips, job);
      port.postMessage({ id: job.id, out }, [out.buffer as ArrayBuffer]);
    } catch (e) {
      port.postMessage({ id: job.id, error: (e as Error).message });
    }
  });
  port.postMessage({ ready: true });
} catch (e) {
  port.postMessage({ failed: (e as Error).message });
}
