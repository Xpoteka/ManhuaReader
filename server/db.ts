/**
 * ManhuaReader's own database (SQLite, through Node's built-in node:sqlite): accounts, sign-ins,
 * reading progress, each account's library ("My library") and the server settings.
 *
 * Series and chapters come from the library folders (library.ts). Before 1.0.0 they were ManhuaScraper's
 * and reading state kept its ids; 1.0.0 gives the same series and chapters those same ids again.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Bumped with each change below; `PRAGMA user_version` holds the version of a database. */
const MIGRATIONS: string[] = [
  // 1: 0.5.0
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY,
     username TEXT NOT NULL UNIQUE COLLATE NOCASE,
     password_hash TEXT,
     role TEXT NOT NULL DEFAULT 'reader' CHECK (role IN ('admin', 'reader')),
     allow_adult INTEGER NOT NULL DEFAULT 0,
     show_adult INTEGER,
     created_at TEXT NOT NULL,
     imported_from INTEGER
   );
   CREATE TABLE sessions (
     token_hash TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     device TEXT,
     created_at TEXT NOT NULL,
     last_used_at TEXT NOT NULL,
     expires_at TEXT NOT NULL
   );
   CREATE INDEX sessions_user ON sessions(user_id);
   CREATE TABLE progress (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     chapter_id INTEGER NOT NULL,
     series_id INTEGER NOT NULL,
     page INTEGER NOT NULL DEFAULT 0,
     pages INTEGER,
     completed INTEGER NOT NULL DEFAULT 0,
     updated_at TEXT NOT NULL,
     PRIMARY KEY (user_id, chapter_id)
   );
   CREATE INDEX progress_series ON progress(user_id, series_id);
   CREATE INDEX progress_updated ON progress(user_id, updated_at);
   CREATE TABLE shelf (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     series_id INTEGER NOT NULL,
     added_at TEXT NOT NULL,
     PRIMARY KEY (user_id, series_id)
   );
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);`,
  // 2: 0.6.0. When a chapter was finished by reading it to the end (not by "mark as read"): the reading week.
  `ALTER TABLE progress ADD COLUMN completed_at TEXT;
   CREATE INDEX progress_completed ON progress(user_id, completed_at);`,
  // 3: 0.8.0. Where in the page the reader is (0 to 1 of its height), so long pages reopen at the exact spot.
  `ALTER TABLE progress ADD COLUMN page_offset REAL;`,
  // 4: 0.9.0. Each account's own AniList / MyAnimeList link, what is on those lists, and the reader's ratings.
  `CREATE TABLE trackers (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     service TEXT NOT NULL,
     remote_user_id TEXT,
     remote_name TEXT,
     access_token TEXT NOT NULL,
     refresh_token TEXT,
     expires_at TEXT,
     import_statuses TEXT NOT NULL DEFAULT 'reading,planning,completed,paused',
     sync_progress INTEGER NOT NULL DEFAULT 1,
     sync_ratings INTEGER NOT NULL DEFAULT 1,
     add_to_list INTEGER NOT NULL DEFAULT 1,
     linked_at TEXT NOT NULL,
     last_sync_at TEXT,
     last_error TEXT,
     last_summary TEXT,
     PRIMARY KEY (user_id, service)
   );
   CREATE TABLE tracker_entries (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     service TEXT NOT NULL,
     remote_id INTEGER NOT NULL,
     series_id INTEGER,
     matched_by TEXT,
     title TEXT NOT NULL,
     alt_titles TEXT NOT NULL DEFAULT '[]',
     cover TEXT,
     total_chapters INTEGER,
     status TEXT,
     progress INTEGER NOT NULL DEFAULT 0,
     score INTEGER,
     local_score INTEGER,
     imported INTEGER NOT NULL DEFAULT 0,
     synced_at TEXT,
     PRIMARY KEY (user_id, service, remote_id)
   );
   CREATE INDEX tracker_entries_series ON tracker_entries(user_id, series_id);
   CREATE TABLE ratings (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     series_id INTEGER NOT NULL,
     score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 100),
     updated_at TEXT NOT NULL,
     PRIMARY KEY (user_id, series_id)
   );`,
  // 5: 0.9.0. 18+ series can be left out of a list's sync; which entries are 18+.
  `ALTER TABLE trackers ADD COLUMN sync_adult INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE tracker_entries ADD COLUMN adult INTEGER NOT NULL DEFAULT 0;`,
  // 6: 1.0.0. ManhuaReader reads library folders itself. Series and chapters get ManhuaReader's own ids.
  // On an upgrade, ids up to the floors are ManhuaScraper's (taken from manhua.json, so reading state from
  // before 1.0.0 and phones' downloads keep pointing at the same chapters); ids of its own start above them.
  `CREATE TABLE libraries (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, added_at TEXT NOT NULL, removed_at TEXT);
   CREATE TABLE lib_series (
     id INTEGER PRIMARY KEY,
     library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
     folder TEXT NOT NULL,
     title TEXT NOT NULL,
     sidecar TEXT,
     comic TEXT,
     cover TEXT,
     signature TEXT,
     added_at TEXT NOT NULL,
     gone_at TEXT,
     UNIQUE (library_id, folder)
   );
   CREATE TABLE lib_chapters (
     id INTEGER PRIMARY KEY,
     series_id INTEGER NOT NULL REFERENCES lib_series(id) ON DELETE CASCADE,
     file TEXT NOT NULL,
     kind TEXT NOT NULL,
     size INTEGER NOT NULL,
     mtime INTEGER NOT NULL,
     number REAL,
     title TEXT,
     volume TEXT,
     published_at TEXT,
     comic TEXT,
     pages TEXT NOT NULL,
     page_count INTEGER NOT NULL,
     sized INTEGER NOT NULL DEFAULT 0,
     fingerprint TEXT,
     added_at TEXT NOT NULL,
     gone_at TEXT,
     UNIQUE (series_id, file)
   );
   CREATE INDEX lib_chapters_added ON lib_chapters(added_at);
   CREATE INDEX lib_chapters_fp ON lib_chapters(fingerprint);
   CREATE TABLE series_meta (
     series_id INTEGER PRIMARY KEY REFERENCES lib_series(id) ON DELETE CASCADE,
     anilist_id INTEGER,
     mal_id INTEGER,
     mangadex_id TEXT,
     mangaupdates_id INTEGER,
     matched_by TEXT,
     manual INTEGER NOT NULL DEFAULT 0,
     adult_override INTEGER,
     data TEXT,
     candidates TEXT,
     fetched_at TEXT,
     error TEXT
   );
   CREATE TABLE requests (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     indexer TEXT NOT NULL,
     indexer_id TEXT NOT NULL,
     title TEXT NOT NULL,
     cover TEXT,
     year TEXT,
     type TEXT,
     status TEXT NOT NULL DEFAULT 'pending',
     note TEXT,
     scraper_series_id INTEGER,
     created_at TEXT NOT NULL,
     decided_by INTEGER,
     decided_at TEXT,
     adult INTEGER NOT NULL DEFAULT 0,
     UNIQUE (indexer, indexer_id)
   );
   INSERT OR REPLACE INTO settings (key, value) SELECT 'legacy_series_floor',
     CAST(CASE WHEN COALESCE(MAX(m), 0) > 0 THEN MAX(MAX(m), 1000000) ELSE 0 END AS TEXT) FROM (
     SELECT MAX(series_id) AS m FROM progress UNION ALL SELECT MAX(series_id) FROM shelf
     UNION ALL SELECT MAX(series_id) FROM ratings UNION ALL SELECT MAX(series_id) FROM tracker_entries);
   INSERT OR REPLACE INTO settings (key, value) SELECT 'legacy_chapter_floor',
     CAST(CASE WHEN COALESCE(MAX(chapter_id), 0) > 0 THEN MAX(MAX(chapter_id), 10000000) ELSE 0 END AS TEXT) FROM progress;`,
  // 1.5.0: two-step sign-in, sign-in details per device, the security log.
  `ALTER TABLE users ADD COLUMN totp_secret TEXT;
   ALTER TABLE users ADD COLUMN totp_pending TEXT;
   ALTER TABLE users ADD COLUMN totp_step INTEGER;
   ALTER TABLE users ADD COLUMN recovery_codes TEXT;
   ALTER TABLE sessions ADD COLUMN ip TEXT;
   ALTER TABLE sessions ADD COLUMN two_factor INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE security_log (
     id INTEGER PRIMARY KEY,
     at TEXT NOT NULL,
     user_id INTEGER,
     username TEXT,
     ip TEXT,
     event TEXT NOT NULL,
     detail TEXT
   );
   CREATE INDEX security_log_at ON security_log(at);`,
  // 8: 1.6.0. Books and audiobooks: a library is either manhua (series of chapters) or books (ebooks and
  // audiobooks, told apart per folder). A book is one folder of audio files, or one ebook (its formats).
  `ALTER TABLE libraries ADD COLUMN kind TEXT NOT NULL DEFAULT 'comics';
   CREATE TABLE books (
     id INTEGER PRIMARY KEY,
     library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
     folder TEXT NOT NULL,
     stem TEXT NOT NULL DEFAULT '',
     kind TEXT NOT NULL CHECK (kind IN ('ebook', 'audiobook')),
     title TEXT NOT NULL,
     facts TEXT NOT NULL DEFAULT '{}',
     files TEXT NOT NULL DEFAULT '[]',
     chapters TEXT NOT NULL DEFAULT '[]',
     cover TEXT,
     content_key TEXT,
     signature TEXT,
     extra TEXT,
     added_at TEXT NOT NULL,
     gone_at TEXT,
     UNIQUE (library_id, folder, kind, stem)
   );
   CREATE INDEX books_added ON books(added_at);
   CREATE INDEX books_content ON books(content_key);
   CREATE TABLE book_progress (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     book_id INTEGER NOT NULL,
     position TEXT,
     fraction REAL NOT NULL DEFAULT 0,
     completed INTEGER NOT NULL DEFAULT 0,
     updated_at TEXT NOT NULL,
     completed_at TEXT,
     PRIMARY KEY (user_id, book_id)
   );
   CREATE INDEX book_progress_updated ON book_progress(user_id, updated_at);
   CREATE TABLE book_shelf (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     book_id INTEGER NOT NULL,
     added_at TEXT NOT NULL,
     PRIMARY KEY (user_id, book_id)
   );`,
  // 9: 1.7.0. The reader's own status for each series in My library (Reading, Plan to read, Completed,
  // Paused, Dropped). Empty: worked out from what was read, the first time it is needed.
  `ALTER TABLE shelf ADD COLUMN status TEXT;`,
  // 10: 1.8.0. The people and companies behind the series (authors, artists, staff, publishers), one row
  // each however many series and sites name them, and who did what on which series.
  `CREATE TABLE people (
     id INTEGER PRIMARY KEY,
     kind TEXT NOT NULL CHECK (kind IN ('person', 'company')),
     name TEXT NOT NULL,
     native TEXT,
     key TEXT NOT NULL,
     sorted_key TEXT NOT NULL,
     anilist_id INTEGER,
     mangaupdates_id INTEGER,
     image_url TEXT,
     details TEXT,
     fetched_at TEXT,
     error TEXT
   );
   CREATE INDEX people_key ON people(kind, key);
   CREATE INDEX people_sorted_key ON people(kind, sorted_key);
   CREATE UNIQUE INDEX people_anilist ON people(anilist_id) WHERE anilist_id IS NOT NULL;
   CREATE UNIQUE INDEX people_mangaupdates ON people(kind, mangaupdates_id) WHERE mangaupdates_id IS NOT NULL;
   CREATE TABLE series_people (
     series_id INTEGER NOT NULL REFERENCES lib_series(id) ON DELETE CASCADE,
     person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
     role TEXT NOT NULL,
     position INTEGER NOT NULL,
     PRIMARY KEY (series_id, person_id, role)
   );
   CREATE INDEX series_people_person ON series_people(person_id);
   CREATE TABLE people_names (
     key TEXT NOT NULL,
     person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
     PRIMARY KEY (key, person_id)
   );
   CREATE INDEX people_names_person ON people_names(person_id);`,
  // 11: 1.10.0. Asks for books and audiobooks (sent to Chaptarr): the author and their id at the source.
  `ALTER TABLE requests ADD COLUMN extra TEXT;`,
  // 12: 1.19.0. Several accounts of one list site per reader: a link has its own id, and its entries hang
  // off that id instead of (reader, site). A link can also be for 18+ series only (only_adult).
  `ALTER TABLE trackers RENAME TO trackers_old;
   ALTER TABLE tracker_entries RENAME TO tracker_entries_old;
   DROP INDEX tracker_entries_series;
   CREATE TABLE trackers (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     service TEXT NOT NULL,
     remote_user_id TEXT,
     remote_name TEXT,
     access_token TEXT NOT NULL,
     refresh_token TEXT,
     expires_at TEXT,
     import_statuses TEXT NOT NULL DEFAULT 'reading,planning,completed,paused',
     sync_progress INTEGER NOT NULL DEFAULT 1,
     sync_ratings INTEGER NOT NULL DEFAULT 1,
     add_to_list INTEGER NOT NULL DEFAULT 1,
     sync_adult INTEGER NOT NULL DEFAULT 1,
     only_adult INTEGER NOT NULL DEFAULT 0,
     linked_at TEXT NOT NULL,
     last_sync_at TEXT,
     last_error TEXT,
     last_summary TEXT
   );
   INSERT INTO trackers (user_id, service, remote_user_id, remote_name, access_token, refresh_token, expires_at, import_statuses,
       sync_progress, sync_ratings, add_to_list, sync_adult, linked_at, last_sync_at, last_error, last_summary)
     SELECT user_id, service, remote_user_id, remote_name, access_token, refresh_token, expires_at, import_statuses,
       sync_progress, sync_ratings, add_to_list, sync_adult, linked_at, last_sync_at, last_error, last_summary
     FROM trackers_old ORDER BY linked_at, user_id, service;
   CREATE UNIQUE INDEX trackers_account ON trackers(user_id, service, remote_user_id);
   CREATE TABLE tracker_entries (
     tracker_id INTEGER NOT NULL REFERENCES trackers(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     remote_id INTEGER NOT NULL,
     series_id INTEGER,
     matched_by TEXT,
     title TEXT NOT NULL,
     alt_titles TEXT NOT NULL DEFAULT '[]',
     cover TEXT,
     total_chapters INTEGER,
     status TEXT,
     progress INTEGER NOT NULL DEFAULT 0,
     score INTEGER,
     local_score INTEGER,
     imported INTEGER NOT NULL DEFAULT 0,
     synced_at TEXT,
     adult INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (tracker_id, remote_id)
   );
   INSERT INTO tracker_entries (tracker_id, user_id, remote_id, series_id, matched_by, title, alt_titles, cover, total_chapters, status,
       progress, score, local_score, imported, synced_at, adult)
     SELECT t.id, e.user_id, e.remote_id, e.series_id, e.matched_by, e.title, e.alt_titles, e.cover, e.total_chapters, e.status,
       e.progress, e.score, e.local_score, e.imported, e.synced_at, e.adult
     FROM tracker_entries_old e JOIN trackers t ON t.user_id = e.user_id AND t.service = e.service;
   CREATE INDEX tracker_entries_series ON tracker_entries(tracker_id, series_id);
   CREATE INDEX tracker_entries_user ON tracker_entries(user_id, series_id);
   DROP TABLE tracker_entries_old;
   DROP TABLE trackers_old;`,
  // 13: 1.23.0. For you: what each reader did with Discover's picks, as the apps see it (on screen on how
  // many days, opened how often and when last). Nothing the reader sets.
  `CREATE TABLE discover_signals (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     item TEXT NOT NULL CHECK (item IN ('series', 'book')),
     item_id INTEGER NOT NULL,
     shown_days INTEGER NOT NULL DEFAULT 0,
     shown_on TEXT,
     opens INTEGER NOT NULL DEFAULT 0,
     opened_at TEXT,
     PRIMARY KEY (user_id, item, item_id)
   );`,
  // 14: 1.24.0. The language each reader chose for the apps (a locales/ code); null: each device's own.
  `ALTER TABLE users ADD COLUMN language TEXT;`,
  // 15: 1.38.0. Whose asks are added at once, without an admin's yes; null follows the server's default.
  `ALTER TABLE users ADD COLUMN can_download INTEGER;`,
  // 16: 1.40.0. The other books of an author one book of was asked for: searched one by one (booksearches.ts).
  `CREATE TABLE author_books (
     author_id INTEGER NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('ebook', 'audiobook')),
     key TEXT NOT NULL,
     chaptarr_id INTEGER NOT NULL,
     title TEXT NOT NULL,
     votes INTEGER NOT NULL DEFAULT 0,
     request_id INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
     tries INTEGER NOT NULL DEFAULT 0,
     searched_at TEXT,
     PRIMARY KEY (author_id, kind, key)
   );`,
  // 17: 1.43.0. Per-page ThumbHash placeholders and gutter-aligned vertical strip slices, keyed by
  // chapter id, page index and chapter file version so edits automatically invalidate stale layouts.
  `CREATE TABLE page_layouts (
     chapter_id INTEGER NOT NULL,
     page_index INTEGER NOT NULL,
     version TEXT NOT NULL,
     thumbhash TEXT NOT NULL,
     slices TEXT,
     PRIMARY KEY (chapter_id, page_index, version)
   );`,
  // 18: 1.47.0. An admin's word on which chapters are side stories (sidestories.ts); without a row the titles decide.
  `CREATE TABLE chapter_side (
     chapter_id INTEGER PRIMARY KEY REFERENCES lib_chapters(id) ON DELETE CASCADE,
     side INTEGER NOT NULL
   );`,
  // 19: 1.50.0. Double series (doubles.ts): folders an admin said are one title, each shown as the series it
  // went into (`kept`: shelves and ratings as they were, to undo it), and those they said are not the same.
  `CREATE TABLE series_merge (
     series_id INTEGER PRIMARY KEY REFERENCES lib_series(id) ON DELETE CASCADE,
     into_id INTEGER NOT NULL REFERENCES lib_series(id) ON DELETE CASCADE,
     merged_at TEXT NOT NULL,
     merged_by INTEGER,
     kept TEXT NOT NULL
   );
   CREATE TABLE series_apart (
     a INTEGER NOT NULL REFERENCES lib_series(id) ON DELETE CASCADE,
     b INTEGER NOT NULL REFERENCES lib_series(id) ON DELETE CASCADE,
     PRIMARY KEY (a, b)
   );`,
  // 20: 1.52.1. EXIF orientation is now applied consistently in imageSize() and slice crops: reset stored
  // chapter dimensions and cached page layouts so EXIF-rotated pages refresh lazily on next open.
  `UPDATE lib_chapters SET sized = 0 WHERE sized = 1;
   DELETE FROM page_layouts;`,
];

export type Db = DatabaseSync;

/** The migration (1-based) that moved series and chapters into ManhuaReader (1.0.0). */
const LIBRARY_MIGRATION = 6;

/** Opens (and upgrades) the database; `upTo` stops at an older version, for the upgrade tests. */
export function openDb(path: string, upTo = MIGRATIONS.length): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA cache_size = -8000;');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL; PRAGMA journal_size_limit = 16777216;');
  const version = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (path !== ':memory:' && version > 0 && version < LIBRARY_MIGRATION && upTo >= LIBRARY_MIGRATION && !existsSync(`${path}.pre-1.0`)) {
    // 1.0.0 changes where series come from: keep the database as it was, to go back to 0.9.x.
    db.exec(`VACUUM INTO '${`${path}.pre-1.0`.replace(/'/g, "''")}'`);
  }
  for (let v = version; v < upTo; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return db;
}

/** Runs `fn` in one transaction. */
export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** ISO 8601 in UTC from what ManhuaScraper's SQLite holds ("2026-12-04 10:00:00.000000", naive = UTC). */
export function toIso(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  let s = value.trim().replace(' ', 'T');
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(s)) s += 'Z';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export class Settings {
  db: Db;
  constructor(db: Db) {
    this.db = db;
  }
  get(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string | null } | undefined;
    return row?.value ?? null;
  }
  set(key: string, value: string | null): void {
    if (value === null) this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
    else this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }
}
