/**
 * Checks an upgrade to ManhuaReader 1.0 before doing it, without changing anything: copies the
 * database, scans the library read-only and says what reading state finds its chapter again.
 *
 *   node scripts/check-upgrade.mts --library /library --reader-db /data/reader.db [--scraper-db manhuascraper.db]
 *
 * --scraper-db: ManhuaScraper's database (a copy), for a library where ManhuaScraper 4.0 has not
 * written manhua.json yet. The script then writes those files into a shadow folder of links (in the
 * temp folder), never into the library itself. Needs Node 22.18 or later.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';

import { openDb } from '../server/db.ts';
import { Library } from '../server/library.ts';

const { values: args } = parseArgs({
  options: { library: { type: 'string' }, 'reader-db': { type: 'string' }, 'scraper-db': { type: 'string' }, sample: { type: 'string', default: '20' } },
});
if (!args.library || !args['reader-db']) {
  console.error('Usage: node scripts/check-upgrade.mts --library <folder> --reader-db <reader.db> [--scraper-db <manhuascraper.db>]');
  process.exit(2);
}
const library = resolve(args.library);
const work = mkdtempSync(join(tmpdir(), 'mr-check-'));
const say = (s: string) => console.log(s);

// 1. A copy of the database (with its -wal), upgraded the way 1.0 does it.
const dbCopy = join(work, 'reader.db');
for (const ext of ['', '-wal', '-shm']) if (existsSync(args['reader-db'] + ext)) copyFileSync(args['reader-db'] + ext, dbCopy + ext);
const db = openDb(dbCopy);
const setting = (k: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) as { value: string } | undefined)?.value ?? null;
say(`Database copied to ${dbCopy} and upgraded (backup ${existsSync(`${dbCopy}.pre-1.0`) ? 'made' : 'not needed'}).`);
say(`Id floors: series ${setting('legacy_series_floor')}, chapters ${setting('legacy_chapter_floor')}`);

// 2. Optional: manhua.json as ManhuaScraper 4.0 will write it, in a shadow folder of links.
let root = library;
if (args['scraper-db']) {
  const sdb = new DatabaseSync(args['scraper-db'], { readOnly: true });
  const series = sdb.prepare('SELECT id, title, folder, adult FROM series').all() as { id: number; title: string; folder: string | null; adult: number }[];
  const chapters = sdb.prepare('SELECT id, series_id, number, file_path FROM chapters WHERE file_path IS NOT NULL').all() as {
    id: number;
    series_id: number;
    number: number;
    file_path: string;
  }[];
  const byFolder = new Map(series.filter((s) => s.folder).map((s) => [s.folder!, s]));
  root = join(work, 'shadow');
  mkdirSync(root);
  let written = 0;
  for (const e of readdirSync(library, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const dir = join(root, e.name);
    mkdirSync(dir);
    for (const f of readdirSync(join(library, e.name))) if (f !== 'manhua.json') symlinkSync(join(library, e.name, f), join(dir, f));
    const s = byFolder.get(e.name);
    if (!s) continue;
    const mine = chapters
      .filter((c) => c.series_id === s.id && c.file_path.startsWith(`${e.name}/`))
      .map((c) => ({ file: posix.relative(e.name, c.file_path), number: c.number, scraper_chapter_id: c.id }));
    writeFileSync(
      join(dir, 'manhua.json'),
      JSON.stringify({ format: 'manhua-series/1', title: s.title, adult: !!s.adult, scraper: { series_id: s.id }, chapters: mine }),
    );
    written++;
  }
  say(
    `Shadow library in ${root}: ${written} manhua.json files from ManhuaScraper's database (${series.length} series, ${chapters.length} chapter files there).`,
  );
}

// 3. Scan, like the first start.
const errors: string[] = [];
const log = console.error;
console.error = (...a: unknown[]) => void errors.push(a.map(String).join(' '));
const lib = new Library({ db, defaultPaths: [root] });
const t0 = Date.now();
const st = await lib.scan();
const secs = (Date.now() - t0) / 1000;
console.error = log;
const c = lib.counts();
say(
  `Scan: ${secs.toFixed(1)} s, ${st.folders} folders, ${c.series} series, ${c.chapters} chapters, ${c.with_sidecar} with manhua.json${st.error ? `, error: ${st.error}` : ''}`,
);
const one = (sql: string, ...p: (string | number)[]) => Number((db.prepare(sql).get(...p) as { n: number }).n);
const floor = Number(setting('legacy_series_floor') ?? 0);
say(
  `Ids: ${one('SELECT COUNT(*) AS n FROM lib_series WHERE id <= ?', floor)} series kept ManhuaScraper's id, ${one('SELECT COUNT(*) AS n FROM lib_series WHERE id > ?', floor)} got a new one`,
);
say(`Files that could not be read: ${errors.length}`);
for (const e of errors.slice(0, 15)) say(`  ${e}`);

// 4. Reading state: does it find its chapter and series again?
const live = (t: string) => `(SELECT id FROM ${t} WHERE gone_at IS NULL)`;
const tables: [string, string, string][] = [
  ['progress (chapters)', 'progress', `chapter_id IN ${live('lib_chapters')}`],
  ['progress (series)', 'progress', `series_id IN ${live('lib_series')}`],
  ['My library', 'shelf', `series_id IN ${live('lib_series')}`],
  ['ratings', 'ratings', `series_id IN ${live('lib_series')}`],
  ['list entries', 'tracker_entries', `series_id IS NULL OR series_id IN ${live('lib_series')}`],
];
for (const [name, table, ok] of tables) {
  const all = one(`SELECT COUNT(*) AS n FROM ${table}`);
  const found = one(`SELECT COUNT(*) AS n FROM ${table} WHERE ${ok}`);
  say(`${name}: ${found} of ${all} found${all - found ? `, ${all - found} not in the library` : ''}`);
}
const lost = db
  .prepare(`SELECT p.series_id, COUNT(*) AS n FROM progress p WHERE p.chapter_id NOT IN ${live('lib_chapters')} GROUP BY p.series_id ORDER BY n DESC LIMIT 10`)
  .all() as { series_id: number; n: number }[];
if (lost.length) say(`Most progress not found, by ManhuaScraper series id: ${lost.map((x) => `${x.series_id} (${x.n})`).join(', ')}`);
const sameSeries = one(
  `SELECT COUNT(*) AS n FROM progress p JOIN lib_chapters c ON c.id = p.chapter_id AND c.gone_at IS NULL WHERE c.series_id <> p.series_id`,
);
say(`Progress rows whose chapter is now in another series: ${sameSeries}`);

// 5. Opening chapters: page sizes are measured on first open.
const ids = (db.prepare('SELECT id FROM lib_chapters WHERE gone_at IS NULL ORDER BY RANDOM() LIMIT ?').all(Number(args.sample)) as { id: number }[]).map(
  (r) => r.id,
);
const t1 = Date.now();
let pages = 0;
let unsized = 0;
for (const id of ids) {
  const ch = lib.chapter(id);
  pages += ch?.page_list.length ?? 0;
  unsized += ch?.page_list.filter((p) => !p.width).length ?? 0;
}
say(`Opened ${ids.length} random chapters in ${((Date.now() - t1) / 1000).toFixed(1)} s: ${pages} pages, ${unsized} without a size`);
say(`Adult series: ${lib.allSeries().filter((s) => s.adult).length}; series without chapters: ${lib.allSeries().filter((s) => !s.chapter_list.length).length}`);
say(`Nothing in ${library} or ${args['reader-db']} was changed. The copy is in ${work}.`);
db.close();
