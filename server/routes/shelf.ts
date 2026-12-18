/** My library (the shelf and each series' status), and Home's rows: Continue, the week, updates and releases. */
import type { User } from '../auth.ts';
import type { Db } from '../db.ts';
import { HttpError, int, readJson, revalidate, type Router } from '../http.ts';
import type { Library } from '../library.ts';
import type { ListSync } from '../listsync.ts';
import { brief, card, derivedStatus, finishedSince, isShelfStatus, progressMap, setShelfStatus, shelfIds } from '../reading.ts';
import { seriesAccess } from './shared.ts';

export type ShelfDeps = {
  db: Db;
  library: Library;
  lists: ListSync;
  hides: (u: User) => boolean;
};

export function shelfRoutes(router: Router, deps: ShelfDeps): void {
  const { db, library, lists, hides } = deps;
  const { visibleSeries, seriesOr404 } = seriesAccess(library, hides);

  router.put('/api/shelf/:id', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    const series = seriesOr404(ctx.user, id);
    // Plan to read, or Reading (Completed) when some (all) of it is read already
    const status = derivedStatus(series, progressMap(db, ctx.user.id, [id]));
    db.prepare('INSERT OR IGNORE INTO shelf (user_id, series_id, added_at, status) VALUES (?, ?, ?, ?)').run(ctx.user.id, id, new Date().toISOString(), status);
    const row = db.prepare('SELECT added_at, status FROM shelf WHERE user_id = ? AND series_id = ?').get(ctx.user.id, id) as {
      added_at: string;
      status: string | null;
    };
    lists.schedule(ctx.user.id, id, 'added');
    return { series_id: id, in_library: true, added_at: row.added_at, my_status: row.status ?? status };
  });

  /** The reader's own status for a series, set by hand; puts it in My library when it isn't there. */
  router.put('/api/shelf/:id/status', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    seriesOr404(ctx.user, id);
    const body = await readJson(ctx.req);
    if (!isShelfStatus(body.status)) throw new HttpError(400, 'status is reading, planning, completed, paused or dropped');
    const was = shelfIds(db, ctx.user.id).has(id);
    setShelfStatus(db, ctx.user.id, id, body.status);
    lists.schedule(ctx.user.id, id, was ? 'status' : 'added');
    const row = db.prepare('SELECT added_at FROM shelf WHERE user_id = ? AND series_id = ?').get(ctx.user.id, id) as { added_at: string };
    return { series_id: id, in_library: true, added_at: row.added_at, my_status: body.status };
  });

  router.delete('/api/shelf/:id', 'user', (ctx) => {
    const id = int(ctx.params.id, 'id');
    const gone = db.prepare('DELETE FROM shelf WHERE user_id = ? AND series_id = ?').run(ctx.user.id, id).changes;
    if (gone) lists.schedule(ctx.user.id, id, 'removed');
    return { series_id: id, in_library: false, added_at: null };
  });

  router.get('/api/continue', 'user', async (ctx) => {
    const limit = int(ctx.url.searchParams.get('limit'), 'limit', { min: 1, max: 100, fallback: 20 });
    const recent = db
      .prepare('SELECT series_id, MAX(updated_at) AS at FROM progress WHERE user_id = ? GROUP BY series_id ORDER BY at DESC')
      .all(ctx.user.id) as { series_id: number }[];
    const byId = new Map(visibleSeries(ctx.user).map((s) => [s.id, s]));
    const progress = progressMap(db, ctx.user.id);
    const shelf = shelfIds(db, ctx.user.id);
    const out = [];
    for (const { series_id } of recent) {
      const s = byId.get(series_id);
      if (!s) continue;
      const c = card(s, progress, shelf);
      if (c.next) out.push(c);
      if (out.length >= limit) break;
    }
    return out;
  });

  // Chapters read to their end since a moment (at most 35 days back): the app groups them by its own days.
  router.get('/api/week', 'user', (ctx) => {
    const raw = ctx.url.searchParams.get('since');
    const floor = Date.now() - 35 * 86_400_000;
    const at = raw ? Date.parse(raw) : Date.now() - 7 * 86_400_000;
    if (Number.isNaN(at)) throw new HttpError(400, 'since is an ISO date and time');
    const since = new Date(Math.max(at, floor)).toISOString();
    return { since, read: finishedSince(db, ctx.user.id, since) };
  });

  router.get('/api/updates', 'user', async (ctx) => {
    const limit = int(ctx.url.searchParams.get('limit'), 'limit', { min: 1, max: 200, fallback: 50 });
    const scope = ctx.url.searchParams.get('scope') ?? 'server';
    if (scope !== 'server' && scope !== 'mine') throw new HttpError(400, 'scope is server or mine');
    const shelf = shelfIds(db, ctx.user.id);
    if (scope === 'mine' && !shelf.size) return [];
    const hide = hides(ctx.user);
    // per_series: the newest chapter of each series instead of every chapter (Home's rows)
    const perSeries = ctx.url.searchParams.get('per_series') === 'true';
    const ids = scope === 'mine' ? [...shelf] : undefined;
    const want = hide ? Math.min(500, limit * 3) : limit;
    const ups = perSeries ? library.latestPerSeries(want, ids) : library.updates(want, ids);
    const shown = ups.filter((u) => !(hide && u.adult)).slice(0, limit);
    const progress = progressMap(db, ctx.user.id, [...new Set(shown.map((u) => u.series_id))]);
    return shown.map((u) => ({
      ...brief(u, progress)!,
      series_id: u.series_id,
      series_title: u.series_title,
      cover: u.cover,
      poster: u.poster,
      downloaded_at: u.downloaded_at,
      in_library: shelf.has(u.series_id),
    }));
  });

  // The agenda's past: what arrived, a day at a time, one entry per series a day, paged back with `before`.
  router.get('/api/releases', 'user', async (ctx) => {
    const q = ctx.url.searchParams;
    const days = int(q.get('days'), 'days', { min: 1, max: 60, fallback: 14 });
    const tz = int(q.get('tz'), 'tz', { min: -840, max: 840, fallback: 0 });
    const before = q.get('before') ?? new Date(Date.now() + tz * 60_000 + 86_400_000).toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(before)) throw new HttpError(400, 'before is a date like 2026-12-06');
    const scope = q.get('scope') ?? 'server';
    if (scope !== 'server' && scope !== 'mine') throw new HttpError(400, 'scope is server or mine');
    const shelf = shelfIds(db, ctx.user.id);
    if (scope === 'mine' && !shelf.size) return { days: [], more: false, before: null };
    const hide = hides(ctx.user);
    const found = library.releases(before, days, tz, scope === 'mine' ? [...shelf] : undefined);
    const progress = progressMap(db, ctx.user.id, [...new Set(found.days.flatMap((d) => d.items.map((g) => g.series.id)))]);
    const out = found.days
      .map((d) => ({
        day: d.day,
        items: d.items
          .filter((g) => !(hide && g.series.adult))
          .map((g) => ({
            series_id: g.series.id,
            series_title: g.series.title,
            cover: g.series.cover,
            poster: g.series.poster,
            adult: !!g.series.adult,
            in_library: shelf.has(g.series.id),
            at: g.at,
            count: g.chapters.length,
            first: brief(g.chapters[0], progress),
            last: brief(g.chapters[g.chapters.length - 1], progress),
            unread: g.chapters.filter((c) => !progress.get(c.id)?.completed).length,
          })),
      }))
      .filter((d) => d.items.length);
    const oldest = found.days.length ? found.days[found.days.length - 1].day : null;
    revalidate(ctx.res);
    return { days: out, more: found.more, before: found.more ? oldest : null };
  });
}
