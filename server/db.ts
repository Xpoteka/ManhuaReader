/**
 * ManhuaReader's own database (SQLite, through Node's built-in node:sqlite): accounts, sign-ins,
 * reading progress, each account's library ("My library") and the server settings.
 *
 * Chapters and series are ManhuaScraper's: progress and the library keep its chapter and series ids.
 */
import { mkdirSync } from 'node:fs';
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
];

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  const version = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  for (let v = version; v < MIGRATIONS.length; v++) {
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
