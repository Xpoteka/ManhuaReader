/**
 * What several groups of routes use: which series a reader may see, sending pictures, the server's
 * public address and secrets kept in Settings.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import type { Kept, PictureSize } from '../artwork.ts';
import type { User } from '../auth.ts';
import type { Settings } from '../db.ts';
import { type Ctx, HANDLED, HttpError, openFile, sendOpenFile } from '../http.ts';
import { msg } from '../i18n.ts';
import type { Library, Series } from '../library.ts';
import { originOf } from '../net.ts';
import type { ServiceKey } from '../trackers.ts';

/** Compares two secrets in constant time. */
export function sameSecret(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** The series a reader may see. */
export function seriesAccess(library: Library, hides: (u: User) => boolean) {
  /** Series this user may see, with or without chapters. */
  function visibleSeries(user: User): Series[] {
    const all = library.allSeries();
    return hides(user) ? all.filter((s) => !s.adult) : all;
  }

  function seriesOr404(user: User, id: number): Series {
    const s = library.seriesById(id);
    if (!s || (s.adult && hides(user))) throw new HttpError(404, msg('Series not found'));
    return s;
  }

  /** May this user see this series? */
  function seesSeries(user: User): (id: number) => boolean {
    const hide = hides(user);
    return (id) => {
      const s = library.seriesById(id);
      return !!s && !(hide && s.adult);
    };
  }

  return { visibleSeries, seriesOr404, seesSeries };
}

export function sendBytes(ctx: Ctx, data: Buffer, type: string, cache: string, etag?: string): typeof HANDLED {
  if (etag && ctx.req.headers['if-none-match'] === etag) {
    ctx.res.writeHead(304, { ETag: etag, 'Cache-Control': cache });
    ctx.res.end();
    return HANDLED;
  }
  ctx.res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': cache, ...(etag ? { ETag: etag } : {}) });
  ctx.res.end(ctx.req.method === 'HEAD' ? undefined : data);
  return HANDLED;
}

/** Sends a picture file from the disk (a smaller copy, shrink.ts); null when it went away meanwhile. */
export async function sendFile(
  ctx: Ctx,
  path: string,
  type: string,
  cache: string,
  etag: string,
  extraHeaders: Record<string, string> = {},
): Promise<typeof HANDLED | null> {
  if (ctx.req.headers['if-none-match'] === etag) {
    ctx.res.writeHead(304, { ETag: etag, 'Cache-Control': cache, ...extraHeaders });
    ctx.res.end();
    return HANDLED;
  }
  const file = await openFile(path);
  if (!file) return null;
  sendOpenFile(ctx.res, file, 200, { 'Content-Type': type, 'Content-Length': file.size, 'Cache-Control': cache, ETag: etag, ...extraHeaders });
  return HANDLED;
}

/** `?size=m` or `?size=s` on a picture: the smaller copy its site keeps (artwork.ts), for lists and rows. */
export function sizeOf(ctx: Ctx): PictureSize | null {
  const size = ctx.url.searchParams.get('size');
  return size === 'm' || size === 's' ? size : null;
}

/**
 * Sends a kept picture (artwork.ts) from the disk. A kept picture never changes (a new address is a new
 * file under a new `?v=`), so the apps keep it for a year and never ask again. `art` forgets one whose
 * file was taken away.
 */
export function keptSender(art: { forget(kept: Kept): void }) {
  return async function sendKept(ctx: Ctx, kept: Kept): Promise<typeof HANDLED> {
    const cache = 'private, max-age=31536000, immutable';
    const etag = `"${kept.key.replace(/[^\w.-]/g, '_')}"`;
    if (ctx.req.headers['if-none-match'] === etag) {
      ctx.res.writeHead(304, { ETag: etag, 'Cache-Control': cache });
      ctx.res.end();
      return HANDLED;
    }
    const file = await openFile(kept.path);
    if (!file) {
      art.forget(kept); // the file was taken away: fetched again the next time
      throw new HttpError(404, msg('No such picture'));
    }
    sendOpenFile(ctx.res, file, 200, { 'Content-Type': kept.type, 'Content-Length': file.size, 'Cache-Control': cache, ETag: etag });
    return HANDLED;
  };
}

/** The server's own addresses, for the list sites and the library webhook. */
export function serverAddresses(settings: Settings) {
  /** The address the list sites send readers back to: Settings' public address, or the one this request came to. */
  function publicBase(req: IncomingMessage | null): string {
    const set = settings.get('public_url');
    if (set) return set;
    // Without a saved public address only a request straight from the home network names it: headers
    // that came through the internet (Host, X-Forwarded-Host) could name any site.
    if (!req || !originOf(req).home) return '';
    return `http://${req.headers.host || 'localhost'}`;
  }
  const redirectUrl = (req: IncomingMessage | null, k: ServiceKey) => `${publicBase(req)}/api/lists/${k}/callback`;
  return { publicBase, redirectUrl };
}

/** The secret ManhuaScraper's download webhook sends (Settings › Library). */
export function hookSecret(settings: Settings): string {
  let s = settings.get('library_hook_secret');
  if (!s) {
    s = randomBytes(24).toString('base64url');
    settings.set('library_hook_secret', s);
  }
  return s;
}
