/** A small router and helpers on top of node:http (no framework, no dependencies). */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';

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
      route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      return { route, params };
    }
    return allowed.length ? { allowed } : null;
  }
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

export function sendJson(res: ServerResponse, status: number, data: unknown, headers: Record<string, string> = {}): void {
  // chapter labels ("Chapter 12") in the reader's language (1.24.0)
  const words = data === undefined ? undefined : chapterWords(requestLanguage(res.req));
  let body: string | Buffer = data === undefined ? '' : JSON.stringify(data, words as Parameters<typeof JSON.stringify>[1]);
  const extra: Record<string, string> = {};
  // big answers (the library with tags, a person's works) go gzipped to apps that take it
  if (body.length > 2048 && /\bgzip\b/.test(String(res.req?.headers['accept-encoding'] ?? ''))) {
    body = gzipSync(body, { level: 6 });
    extra['Content-Encoding'] = 'gzip';
    extra.Vary = 'Accept-Encoding';
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extra,
    ...headers,
  });
  res.end(res.req?.method === 'HEAD' ? undefined : body);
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
