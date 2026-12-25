/** A small router and helpers on top of node:http (no framework, no dependencies). */
import { createHash } from 'node:crypto';
import { type FileHandle, open } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream';
import { gzip, gzipSync } from 'node:zlib';

import type { Session, User } from './auth.ts';
import { chapterWords, type Msg, requestLanguage, tr } from './i18n.ts';
import type { Origin } from './net.ts';

export class HttpError extends Error {
  status: number;
  headers: Record<string, string>;
  /** More fields for the JSON answer, next to `detail`. */
  extra: Record<string, unknown>;
  /** A message to say in the reader's language (`msg()`); `message` is its English. */
  said: Msg | null;
  constructor(status: number, message: string | Msg, headers: Record<string, string> = {}, extra: Record<string, unknown> = {}) {
    super(typeof message === 'string' ? message : tr('en', message.key, message.vars));
    this.said = typeof message === 'string' ? null : message;
    this.status = status;
    this.headers = headers;
    this.extra = extra;
  }

  /** The message in the language of the request (1.24.0). */
  text(req: IncomingMessage | undefined): string {
    return this.said ? tr(requestLanguage(req), this.said.key, this.said.vars) : this.message;
  }
}

export type Ctx = {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: Record<string, string>;
  /** The signed-in user (routes that need a sign-in only). */
  user: User;
  /** The sign-in behind the request (routes that need a sign-in only). */
  session: Session;
  /** The bearer token of the request, if any (on picture routes: maybe a picture token). */
  token: string | null;
  /** The reader's address (from the proxy's headers behind a tunnel). */
  ip: string;
  /** Where the request comes from: the home network or the internet. */
  origin: Origin;
};

/** Returned by a handler that wrote the response itself (images, files). */
export const HANDLED = Symbol('handled');

export type Handler = (ctx: Ctx) => unknown | Promise<unknown>;
/**
 * open: anyone. user: a signed-in account (token in the Authorization header). media: the same, and
 * `?token=` may carry a picture token (pictures, files: what `<img>` and media players load). admin:
 * an admin, from the home network, or from anywhere with two-step sign-in (Settings › Security).
 */
export type Access = 'open' | 'user' | 'media' | 'admin';

type Route = { method: string; pattern: RegExp; keys: string[]; handler: Handler; access: Access };

export class Router {
  routes: Route[] = [];

  add(method: string, path: string, access: Access, handler: Handler): void {
    const keys: string[] = [];
    const source = path.replace(/:(\w+)/g, (_m, key: string) => {
      keys.push(key);
      return '([^/]+)';
    });
    this.routes.push({ method, pattern: new RegExp(`^${source}$`), keys, handler, access });
  }

  get(path: string, access: Access, handler: Handler): void {
    this.add('GET', path, access, handler);
  }
  post(path: string, access: Access, handler: Handler): void {
    this.add('POST', path, access, handler);
  }
  put(path: string, access: Access, handler: Handler): void {
    this.add('PUT', path, access, handler);
  }
  delete(path: string, access: Access, handler: Handler): void {
    this.add('DELETE', path, access, handler);
  }

  /** The route for a request, or null; `methods` lists what the path allows when only the method is wrong. */
  match(method: string, pathname: string): { route: Route; params: Record<string, string> } | { allowed: string[] } | null {
    const allowed: string[] = [];
    for (const route of this.routes) {
      const m = route.pattern.exec(pathname);
      if (!m) continue;
      const head = method === 'HEAD' && route.method === 'GET';
      if (route.method !== method && !head) {
        allowed.push(route.method);
        continue;
      }
      const params: Record<string, string> = {};
      try {
        route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      } catch {
        // "%E0%A4%A" and the like: a broken address, not a server error
        throw new HttpError(400, 'Bad address');
      }
      return { route, params };
    }
    return allowed.length ? { allowed } : null;
  }
}

/** A small request body as text (forms). */
export async function readText(req: IncomingMessage, limit = 64 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Too much data');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function readJson(req: IncomingMessage, limit = 4 * 1024 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Too much data');
    chunks.push(chunk as Buffer);
  }
  if (!size) return {};
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new HttpError(400, 'Send a JSON object');
}

/** Marks an answer whose JSON may be revalidated: it gets an ETag, and an unchanged one answers 304 (1.34.0). */
const REVALIDATE = Symbol('revalidate');
export function revalidate(res: ServerResponse): void {
  (res as unknown as Record<symbol, boolean>)[REVALIDATE] = true;
}

/** Answers this big are gzipped off the main thread; smaller ones at once. */
const ASYNC_GZIP_FROM = 64 * 1024;
/** The last few big answers gzipped, by their content: the library list is asked for often and changes rarely. */
const gzipped = new Map<string, Buffer>();
let gzippedBytes = 0;
const GZIP_CACHE_ENTRIES = 8;
const GZIP_CACHE_MAX_BYTES = 8 * 1024 * 1024;

/** Whether an If-None-Match header names this ETag. */
export function etagMatches(req: IncomingMessage | undefined, etag: string): boolean {
  const h = req?.headers['if-none-match'];
  if (!h) return false;
  const bare = etag.replace(/^W\//, '');
  return h.split(',').some((t) => t.trim() === '*' || t.trim().replace(/^W\//, '') === bare);
}

export function sendJson(res: ServerResponse, status: number, data: unknown, headers: Record<string, string> = {}): void {
  // chapter labels ("Chapter 12") in the reader's language (1.24.0)
  const words = data === undefined ? undefined : chapterWords(requestLanguage(res.req));
  const text = data === undefined ? '' : JSON.stringify(data, words as Parameters<typeof JSON.stringify>[1]);
  const extra: Record<string, string> = {};
  const head = res.req?.method === 'HEAD';
  const zip = text.length > 2048 && /\bgzip\b/.test(String(res.req?.headers['accept-encoding'] ?? ''));
  let hash: string | null = null;
  const digest = () => (hash ??= createHash('sha1').update(text).digest('base64url'));
  if ((res as unknown as Record<symbol, boolean>)[REVALIDATE] && status === 200) {
    const etag = `W/"${digest()}"`;
    extra.ETag = etag;
    extra['Cache-Control'] = 'private, no-cache';
    extra.Vary = 'Accept-Encoding';
    if (etagMatches(res.req, etag)) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': 'private, no-cache', Vary: 'Accept-Encoding', ...headers });
      res.end();
      return;
    }
  }
  const finish = (body: string | Buffer, zipped: boolean) => {
    if (zipped) {
      extra['Content-Encoding'] = 'gzip';
      extra.Vary = 'Accept-Encoding';
    }
    if (res.destroyed) return;
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(body),
      ...extra,
      ...headers,
    });
    res.end(head ? undefined : body);
  };
  // big answers (the library with tags, a person's works) go gzipped to apps that take it
  if (!zip) return finish(text, false);
  if (text.length < ASYNC_GZIP_FROM) return finish(gzipSync(text, { level: 6 }), true);
  const key = digest();
  const had = gzipped.get(key);
  if (had) {
    gzipped.delete(key);
    gzipped.set(key, had);
    return finish(had, true);
  }
  gzip(text, { level: 6 }, (err, out) => {
    if (err) return finish(text, false);
    const prev = gzipped.get(key);
    if (prev) gzippedBytes -= prev.length;
    gzipped.delete(key);
    gzipped.set(key, out);
    gzippedBytes += out.length;
    while (gzipped.size > GZIP_CACHE_ENTRIES || (gzippedBytes > GZIP_CACHE_MAX_BYTES && gzipped.size > 1)) {
      const oldestKey = gzipped.keys().next().value as string;
      gzippedBytes -= gzipped.get(oldestKey)?.length ?? 0;
      gzipped.delete(oldestKey);
    }
    finish(out, true);
  });
}

/** A file opened to be sent, with its size from the open file itself (no gap between looking and opening). */
export type OpenFile = { handle: FileHandle; size: number; mtimeMs: number };

/** Opens a file to send; null when it is gone or isn't a file. */
export async function openFile(path: string): Promise<OpenFile | null> {
  let handle: FileHandle;
  try {
    handle = await open(path, 'r');
  } catch {
    return null;
  }
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw new Error('not a file');
    return { handle, size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    await handle.close().catch(() => {});
    return null;
  }
}

/**
 * Streams an open file (or a part of it: `start` to `end`, inclusive) into the answer, whose head is
 * written already, and closes the file. A read error or a reader who goes away ends the answer and
 * closes the file: never an error left unhandled.
 */
export function pipeFile(res: ServerResponse, file: OpenFile, range: { start?: number; end?: number } = {}): void {
  const close = () => void file.handle.close().catch(() => {});
  if (res.destroyed || res.writableEnded || res.socket?.destroyed || res.req?.method === 'HEAD') {
    close();
    if (!res.destroyed && !res.writableEnded) res.end();
    return;
  }
  let stream: ReturnType<FileHandle['createReadStream']>;
  try {
    stream = file.handle.createReadStream({ start: range.start, end: range.end, autoClose: true });
  } catch {
    close();
    res.destroy();
    return;
  }
  stream.once('close', close);
  pipeline(stream, res, (err) => {
    close();
    if (err) {
      stream.destroy();
      res.destroy();
    }
  });
}

/** Writes response headers and streams `file`, guaranteeing `file.handle` is closed even if `res` is gone. */
export function sendOpenFile(
  res: ServerResponse,
  file: OpenFile,
  status: number,
  headers: Record<string, string | number>,
  range: { start?: number; end?: number } = {},
): void {
  if (res.destroyed || res.writableEnded || res.socket?.destroyed) {
    void file.handle.close().catch(() => {});
    return;
  }
  try {
    res.writeHead(status, headers);
  } catch {
    void file.handle.close().catch(() => {});
    return;
  }
  pipeFile(res, file, range);
}

/** Opens and sends a whole file with these headers (Content-Length added); false when the file is gone. */
export async function sendWholeFile(res: ServerResponse, path: string, status: number, headers: Record<string, string | number>): Promise<boolean> {
  const file = await openFile(path);
  if (!file) return false;
  sendOpenFile(res, file, status, { ...headers, 'Content-Length': file.size });
  return true;
}

/** Small checks for request bodies. */
export function str(v: unknown, name: string, { optional = false } = {}): string | undefined {
  if (v === undefined || v === null) {
    if (optional) return undefined;
    throw new HttpError(400, `${name} is missing`);
  }
  if (typeof v !== 'string') throw new HttpError(400, `${name} must be text`);
  return v;
}

export function bool(v: unknown, name: string): boolean | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') throw new HttpError(400, `${name} must be true or false`);
  return v;
}

export function int(v: string | number | null | undefined, name: string, { min = -Infinity, max = Infinity, fallback }: { min?: number; max?: number; fallback?: number } = {}): number {
  if ((v === undefined || v === null || v === '') && fallback !== undefined) return fallback;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${name} must be a whole number${Number.isFinite(min) ? ` from ${min}` : ''}${Number.isFinite(max) ? ` to ${max}` : ''}`);
  return n;
}
