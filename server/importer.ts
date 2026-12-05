/**
 * Import of what ManhuaScraper 2.1.0 to 2.4.x kept for the reader: accounts (with their password
 * hashes), reading progress and each account's library. ManhuaScraper 3.0.0 hands it out once at
 * `/api/content/reader-export`. Importing again is safe: accounts are matched by name, newer
 * progress wins, and nothing already here is overwritten.
 */
import { Accounts, type Role } from './auth.ts';
import { type Db, Settings, nowIso, toIso, tx } from './db.ts';
import type { ReaderExport } from './scraper.ts';

export type ImportSummary = {
  at: string;
  users_added: string[];
  users_matched: string[];
  progress: number;
  shelf: number;
};

export function importReaderState(db: Db, accounts: Accounts, data: ReaderExport): ImportSummary {
  const summary: ImportSummary = { at: nowIso(), users_added: [], users_matched: [], progress: 0, shelf: 0 };
  tx(db, () => {
    const ids = new Map<number, number>();
    for (const u of data.users ?? []) {
      if (!u || typeof u.username !== 'string' || !u.username.trim() || !Number.isInteger(u.id)) continue;
      const existing = accounts.find(u.username);
      if (existing) {
        ids.set(u.id, existing.id);
        summary.users_matched.push(existing.username);
        continue;
      }
      const role: Role = u.role === 'admin' ? 'admin' : 'reader';
      const created = accounts.insertImported({
        username: u.username.trim(),
        password_hash: typeof u.password_hash === 'string' ? u.password_hash : null,
        role,
        allow_adult: !!u.allow_adult,
        show_adult: u.show_adult === null || u.show_adult === undefined ? null : !!u.show_adult,
        created_at: toIso(u.created_at),
        imported_from: u.id,
      });
      ids.set(u.id, created.id);
      summary.users_added.push(created.username);
    }
    const upsert = db.prepare(
      `INSERT INTO progress (user_id, chapter_id, series_id, page, pages, completed, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, chapter_id) DO UPDATE SET series_id = excluded.series_id, page = excluded.page, pages = excluded.pages,
         completed = excluded.completed, updated_at = excluded.updated_at
       WHERE excluded.updated_at > progress.updated_at`,
    );
    for (const p of data.progress ?? []) {
      const uid = ids.get(p.user_id);
      if (uid === undefined || !Number.isInteger(p.chapter_id) || !Number.isInteger(p.series_id)) continue;
      const r = upsert.run(uid, p.chapter_id, p.series_id, Math.max(0, Number(p.page) || 0), p.pages ?? null, p.completed ? 1 : 0, toIso(p.updated_at) ?? nowIso());
      summary.progress += Number(r.changes);
    }
    const shelf = db.prepare('INSERT OR IGNORE INTO shelf (user_id, series_id, added_at) VALUES (?, ?, ?)');
    for (const s of data.shelf ?? []) {
      const uid = ids.get(s.user_id);
      if (uid === undefined || !Number.isInteger(s.series_id)) continue;
      summary.shelf += Number(shelf.run(uid, s.series_id, toIso(s.added_at) ?? nowIso()).changes);
    }
    new Settings(db).set('import_summary', JSON.stringify(summary));
  });
  return summary;
}
