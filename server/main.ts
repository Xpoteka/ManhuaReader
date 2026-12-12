/**
 * Starts ManhuaReader's server: `node server/main.ts` (Node 22.18 or later, no build step).
 *
 *   PORT                    8080
 *   MANHUAREADER_DATA       where reader.db lives (/data in Docker)
 *   MANHUAREADER_WEB        the web build to serve (dist/)
 *   MANHUAREADER_LIBRARY    library folders, separated by ":" (/library in Docker); added on the first start
 *   MANHUAREADER_BOOKS      book and audiobook folders, separated by ":" (e.g. /books:/audiobooks); added on the first start
 *   CHAPTARR_URL            optional: Chaptarr's address, as this server reaches it (details, covers, upcoming books)
 *   CHAPTARR_API_KEY        optional: its API key (Settings › General there)
 *   MANHUASCRAPER_URL       optional: ManhuaScraper's address, as this server reaches it
 *   MANHUASCRAPER_API_KEY   optional: its API key (Settings › Security there)
 *   MANHUAREADER_METADATA   "off": never look details up on AniList, MangaUpdates or MangaDex
 *   MANHUAREADER_LIBRARY_ROOTS  folders an admin may add libraries in, separated by ":" (/library in Docker)
 *
 * The library folders and ManhuaScraper are defaults: an admin can change them in the app's Settings.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApp } from './app.ts';
import { openDb, Settings } from './db.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const version = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version;
const dataDir = resolve(process.env.MANHUAREADER_DATA ?? join(root, 'data'));
const port = Number(process.env.PORT ?? 8080);

const db = openDb(join(dataDir, 'reader.db'));
if (/^(off|0|false|no)$/i.test(process.env.MANHUAREADER_METADATA ?? '')) new Settings(db).set('metadata', '0');
const app = createApp({
  db,
  version,
  webRoot: resolve(process.env.MANHUAREADER_WEB ?? join(root, 'dist')),
  dataDir,
  libraryPaths: (process.env.MANHUAREADER_LIBRARY ?? '').split(':').filter(Boolean),
  bookPaths: (process.env.MANHUAREADER_BOOKS ?? '').split(':').filter(Boolean),
  chaptarrUrl: process.env.CHAPTARR_URL ?? '',
  chaptarrApiKey: process.env.CHAPTARR_API_KEY ?? '',
  libraryRoots: (process.env.MANHUAREADER_LIBRARY_ROOTS ?? '').split(':').filter(Boolean),
  // where the container's mounts are listed (the end-to-end tests point it elsewhere)
  mountInfo: process.env.MANHUAREADER_MOUNTINFO || undefined,
  // Every library: a quick look every 15 minutes (only changed folders are read again).
  scanEveryMs: 15 * 60_000,
  metadataBackground: true,
  // smaller copies of covers made ahead of time (pages: when a phone asks); MANHUAREADER_SHRINK=off: pictures as they are
  shrink: !/^(off|0|false|no)$/i.test(process.env.MANHUAREADER_SHRINK ?? ''),
  shrinkAhead: true,
  scraperUrl: process.env.MANHUASCRAPER_URL ?? '',
  scraperApiKey: process.env.MANHUASCRAPER_API_KEY ?? '',
  // Every linked AniList and MyAnimeList, every 15 minutes (and a minute after starting). What is read,
  // rated, added or taken out here goes to the lists a few seconds later, without waiting for this.
  listSyncEveryMs: 15 * 60_000,
});
setTimeout(() => void app.lists.syncAll(), 60_000).unref();
void app.library.scan();
void app.books.scan();

const server = createServer((req, res) => void app.handle(req, res));
server.listen(port, process.env.HOST ?? '0.0.0.0', () => {
  console.log(`ManhuaReader ${version} on port ${port} (data in ${dataDir})`);
});
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    server.close();
    app.close();
    db.close();
    process.exit(0);
  });
}
