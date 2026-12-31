/** A ManhuaReader server on a random port over a test library folder, for the tests. */
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp } from '../app.ts';
import { ITERATIONS } from '../auth.ts';
import { type Db, openDb } from '../db.ts';
import type { MetadataUrls } from '../metadata.ts';
import type { TrackerUrls } from '../trackers.ts';
import { SCRAPER_KEY } from './fakemeta.ts';
import { makeLibrary } from './fixtures.ts';

ITERATIONS.value = 1000; // fast hashing in tests

export type Reader = {
  url: string;
  app: ReturnType<typeof createApp>;
  /** The library folder. */
  lib: string;
  call: (
    method: string,
    path: string,
    opts?: { token?: string | null; body?: unknown; headers?: Record<string, string> },
  ) => Promise<{ status: number; body: any; headers: Headers }>;
  close: () => Promise<void>;
};

/** Nothing listens there: metadata look-ups fail fast unless a test brings fakeMeta(). */
const NOWHERE: MetadataUrls = { anilist: 'http://127.0.0.1:1', mangaupdates: 'http://127.0.0.1:1', mangadex: 'http://127.0.0.1:1' };

export type ReaderOptions = {
  webRoot?: string;
  dbPath?: string;
  db?: Db;
  trackerUrls?: TrackerUrls;
  metadataUrls?: MetadataUrls;
  /** The library folder (default: a new copy of makeLibrary()); null: no library. */
  lib?: string | null;
  /** Keep ManhuaScraper's ids as on an upgrade from 0.9.x (default true, so the ids are the ones in fixtures.ts). */
  legacyIds?: boolean;
  /** Scan before the first request (default true). */
  scan?: boolean;
  scraperUrl?: string;
  /** A book library folder (see bookfixtures.ts), added as a books library. */
  books?: string;
  /** Chaptarr's address (a fake one); its key is CHAPTARR_KEY. */
  chaptarrUrl?: string;
  libraryRoots?: string[];
  /** A mountinfo file (see folders.ts); default: one that lists nothing. */
  mountInfo?: string;
  /** Pre-warm covers ahead of time (default false in tests). */
  shrinkAhead?: boolean;
  /** Delay before startup cover pre-warming (ms, default 20_000). */
  shrinkAheadDelayMs?: number;
};

export const CHAPTARR_KEY = 'chaptarr-test-key';

export async function readerServer(opts: ReaderOptions = {}): Promise<Reader> {
  const db = opts.db ?? openDb(opts.dbPath ?? ':memory:');
  if (opts.legacyIds !== false) {
    const set = db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = MAX(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER))',
    );
    set.run('legacy_series_floor', '1000000');
    set.run('legacy_chapter_floor', '10000000');
  }
  const lib = opts.lib === undefined ? makeLibrary() : opts.lib;
  const app = createApp({
    db,
    version: '1.0.0',
    webRoot: opts.webRoot ?? null,
    dataDir: mkdtempSync(join(tmpdir(), 'mr-data-')),
    libraryPaths: lib ? [lib] : [],
    bookPaths: opts.books ? [opts.books] : [],
    chaptarrUrl: opts.chaptarrUrl ?? '',
    chaptarrApiKey: opts.chaptarrUrl ? CHAPTARR_KEY : '',
    scraperUrl: opts.scraperUrl ?? '',
    scraperApiKey: opts.scraperUrl ? SCRAPER_KEY : '',
    trackerUrls: opts.trackerUrls,
    listPushDelayMs: 0,
    metadataUrls: opts.metadataUrls ?? NOWHERE,
    metadataGaps: { anilist: 0, mangaupdates: 0, mangadex: 0 },
    metadataBackground: false,
    quiet: true,
    shrinkAhead: opts.shrinkAhead,
    shrinkAheadDelayMs: opts.shrinkAheadDelayMs,
    libraryRoots: opts.libraryRoots,
    mountInfo: opts.mountInfo ?? '/nonexistent/mountinfo',
  });
  if (opts.scan !== false) await app.library.scan();
  if (opts.scan !== false && opts.books) await app.books.scan();
  if (opts.scan !== false && opts.books && opts.chaptarrUrl) await app.chaptarr.sync();
  const server = createServer((req, res) => void app.handle(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call: Reader['call'] = async (method, path, o = {}) => {
    const headers: Record<string, string> = { ...o.headers };
    if (o.token) headers.Authorization = `Bearer ${o.token}`;
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(url + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: res.status, body, headers: res.headers };
  };
  return {
    url,
    app,
    call,
    lib: lib ?? '',
    close: () =>
      new Promise<void>((r) => {
        server.close(() => {
          app.close();
          void Promise.all([app.library.idle(), app.books.idle()]).then(() => {
            app.db.close();
            r();
          });
        });
        server.closeAllConnections();
      }),
  };
}

/** Creates the first admin (setup) and a reader; returns their tokens. */
export async function twoUsers(r: Reader): Promise<{ admin: string; reader: string; readerId: number }> {
  const setup = await r.call('POST', '/api/setup', { body: { username: 'owner', password: 'owner-pass' } });
  if (setup.status !== 200) throw new Error(JSON.stringify(setup.body));
  const admin = setup.body.token;
  const added = await r.call('POST', '/api/users', { token: admin, body: { username: 'alice', password: 'alice-pass' } });
  if (added.status !== 201) throw new Error(JSON.stringify(added.body));
  const login = await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' } });
  return { admin, reader: login.body.token, readerId: added.body.id };
}
