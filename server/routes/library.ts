/** The library: its series as cards, its search beyond titles, and the people and companies credited on it. */
import { sizesHint } from '../artwork.ts';
import type { User } from '../auth.ts';
import type { Db } from '../db.ts';
import { HttpError, int, revalidate, type Router } from '../http.ts';
import { msg, requestLanguage } from '../i18n.ts';
import type { Library } from '../library.ts';
import { artVersion, type Metadata } from '../metadata.ts';
import { nameKey, type People, type PeopleRole } from '../people.ts';
import { card, progressMap, shelfIds, shelfStatuses } from '../reading.ts';
import { LibraryVersions } from '../slimlibrary.ts';
import { keptSender, seriesAccess, sizeOf } from './shared.ts';

export type LibraryDeps = {
  db: Db;
  library: Library;
  metadata: Metadata;
  people: People;
  hides: (u: User) => boolean;
};

export function libraryRoutes(router: Router, deps: LibraryDeps): void {
  const { db, library, metadata, people, hides } = deps;
  const { visibleSeries, seesSeries } = seriesAccess(library, hides);
  const sendKept = keptSender(metadata.art);
  const versions = new LibraryVersions();

  // ------------------------------------------------------------------ the library

  router.get('/api/library', 'user', async (ctx) => {
    const scope = ctx.url.searchParams.get('scope') ?? 'server';
    if (scope !== 'server' && scope !== 'mine') throw new HttpError(400, 'scope is server or mine');
    const all = ctx.url.searchParams.get('all') === 'true';
    const series = visibleSeries(ctx.user);
    const progress = progressMap(db, ctx.user.id);
    const shelf = shelfIds(db, ctx.user.id);
    const pick = scope === 'mine' ? series.filter((s) => shelf.has(s.id)) : series.filter((s) => all || s.chapter_list.length);
    const statuses = shelfStatuses(db, ctx.user.id);
    const hide = hides(ctx.user);
    const cards = pick.map((s) => ({ ...card(s, progress, shelf, statuses), tags: tagNames(s.id, hide), people: people.idsForSeries(s.id) }));
    // 1.46.0: names said once, empty fields left out, and only what changed since the version the app has
    if (ctx.url.searchParams.get('slim') === '1' && scope === 'server' && !all)
      return versions.answer(ctx.user.id, `${requestLanguage(ctx.req)}${hide ? '' : '+'}`, cards, ctx.url.searchParams.get('since'));
    revalidate(ctx.res); // big and seldom changed: an unchanged list answers 304 (1.34.0)
    // `people`: who is credited (ids), for the Staff and Studios filters; their names come from /api/library/people (1.14.0)
    return cards;
  });

  /** The names the Library's Staff and Studios filters offer (1.14.0): everyone credited on a series this user may see. */
  router.get('/api/library/people', 'user', (ctx) => people.filterNames(seesSeries(ctx.user)));

  /** A series' tag names (1.8.0, for the Library's tag filter); 18+ tags not for those who hide 18+. */
  function tagNames(seriesId: number, hide: boolean): string[] {
    return (metadata.summary(seriesId)?.tags ?? []).filter((t) => !(hide && t.adult)).map((t) => t.name);
  }

  /**
   * The Library's search beyond titles (1.8.0): other titles, people and companies, tags and genres.
   * The app matches titles itself (also offline); this adds the rest, and the people who match.
   */
  router.get('/api/search', 'user', (ctx) => {
    const q = (ctx.url.searchParams.get('q') ?? '').trim();
    if (q.length < 2) return { series: [], people: [], people_total: 0, tags: [] };
    const low = q.toLowerCase();
    const sees = seesSeries(ctx.user);
    const hide = hides(ctx.user);
    const hits = new Map<number, { id: number; field: string; text: string }>();
    const tagCounts = new Map<string, number>();
    for (const s of visibleSeries(ctx.user)) {
      if (s.title.toLowerCase().includes(low)) continue; // the app finds those
      const facts = metadata.facts(s.id);
      const alt = facts?.alt_titles.find((t) => t.toLowerCase().includes(low));
      if (alt) {
        hits.set(s.id, { id: s.id, field: 'title', text: alt });
        continue;
      }
      const tag = tagNames(s.id, hide).find((t) => t.toLowerCase().includes(low)) ?? s.genres.find((g) => g.toLowerCase().includes(low));
      if (tag) hits.set(s.id, { id: s.id, field: 'tag', text: tag });
    }
    for (const s of visibleSeries(ctx.user)) {
      for (const t of new Set([...tagNames(s.id, hide), ...s.genres])) if (t.toLowerCase().includes(low)) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    }
    for (const [id, name] of people.seriesByName(q))
      if (!hits.has(id) && sees(id) && !library.seriesById(id)!.title.toLowerCase().includes(low)) hits.set(id, { id, field: 'person', text: name });
    const found = people.list({ visible: sees, q, sort: 'works' });
    const k = nameKey(q);
    return {
      series: [...hits.values()],
      people: found.slice(0, 12),
      people_total: found.length,
      tags: [...tagCounts.entries()]
        .sort((a, b) => Number(nameKey(b[0]) === k) - Number(nameKey(a[0]) === k) || b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 8)
        .map(([name, count]) => ({ name, count })),
    };
  });

  // ------------------------------------------------------------------ people and companies (1.8.0)

  router.get('/api/people', 'user', (ctx) => {
    const q = ctx.url.searchParams;
    const role = q.get('role') || null;
    if (role && !['author', 'artist', 'staff', 'publisher'].includes(role)) throw new HttpError(400, 'role is author, artist, staff or publisher');
    const sort = q.get('sort') === 'works' ? 'works' : 'name';
    const limit = int(q.get('limit'), 'limit', { min: 1, max: 500, fallback: 100 });
    const offset = int(q.get('offset'), 'offset', { min: 0, max: 1_000_000, fallback: 0 });
    const all = people.list({ visible: seesSeries(ctx.user), q: q.get('q') ?? '', role: role as PeopleRole | null, sort });
    return { total: all.length, people: all.slice(offset, offset + limit) };
  });

  /** Somebody visible to this user: credited on a series they may see. */
  function personOr404(user: User, id: number) {
    const r = people.row(id);
    const sees = seesSeries(user);
    if (!r || !people.credits(id).some((c) => sees(c.series_id))) throw new HttpError(404, msg('Nobody by that id'));
    return r;
  }

  /**
   * A person's page. It never waits for another site unless asked to: `?wait=` (seconds, at most 25)
   * holds the answer until their first details arrive, for the app's second request when the first said
   * "pending" (1.13.0). Without it (apps before 1.13.0): three seconds at most.
   */
  router.get('/api/people/:id', 'user', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    personOr404(ctx.user, id);
    const wait = ctx.url.searchParams.get('wait');
    // `ahead`: the app fetches the page before anybody opens it, so its look-up stands behind the ones somebody waits for
    await people.ensure(id, wait === null ? 3_000 : int(wait, 'wait', { min: 0, max: 25 }) * 1000, ctx.url.searchParams.get('ahead') === '1' ? 'soon' : 'now');
    const r = people.row(id)!;
    const sees = seesSeries(ctx.user);
    const hide = hides(ctx.user);
    const credits = people.credits(id).filter((c) => sees(c.series_id));
    const roles = new Map<number, string[]>();
    for (const c of credits) {
      const list = roles.get(c.series_id) ?? [];
      if (!list.includes(c.role)) list.push(c.role);
      roles.set(c.series_id, list);
    }
    const ids = [...roles.keys()];
    const progress = progressMap(db, ctx.user.id, ids);
    const shelf = shelfIds(db, ctx.user.id);
    const statuses = shelfStatuses(db, ctx.user.id);
    const d = people.details(r);
    const onServer = new Map<string, number>();
    const works: Record<string, unknown>[] = ids.map((sid) => {
      const s = library.seriesById(sid)!;
      const m = metadata.row(sid);
      const md = metadata.summary(sid);
      if (m?.anilist_id) onServer.set(`al:${m.anilist_id}`, sid);
      if (m?.mangaupdates_id) onServer.set(`mu:${m.mangaupdates_id}`, sid);
      onServer.set(`t:${nameKey(s.title)}`, sid);
      const c = card(s, progress, shelf, statuses);
      return {
        series_id: sid,
        title: s.title,
        date: md?.start_date ?? s.year ?? null,
        roles: roles.get(sid)!,
        type: s.type,
        format: null,
        status: s.status,
        cover: s.cover,
        poster: s.poster,
        image: null,
        url: null,
        adult: !!s.adult,
        chapters: c.chapters,
        unread: c.unread,
        in_library: c.in_library,
        my_status: c.my_status,
      };
    });
    (d?.works ?? []).forEach((w, i) => {
      if (hide && w.adult) return;
      const sid =
        (w.anilist_id && onServer.get(`al:${w.anilist_id}`)) ||
        (w.mangaupdates_id && onServer.get(`mu:${w.mangaupdates_id}`)) ||
        onServer.get(`t:${nameKey(w.title)}`);
      if (sid) {
        // the same work: what the site knows fills in a date and roles the series doesn't have
        const mine = works.find((x) => x.series_id === sid)!;
        mine.date ??= w.date;
        return;
      }
      works.push({
        series_id: null,
        title: w.title,
        date: w.date,
        roles: w.roles,
        type: w.country ? (({ KR: 'Manhwa', CN: 'Manhua', TW: 'Manhua', HK: 'Manhua', JP: 'Manga' } as Record<string, string>)[w.country] ?? null) : null,
        format: w.format,
        status: w.status,
        cover: null,
        poster: null,
        image: w.image ? `/api/people/${id}/art/work-${i}?v=${artVersion(w.image)}${sizesHint(w.image)}` : null,
        url: w.url,
        adult: w.adult,
      });
    });
    // oldest first; works without a date at the end, A to Z
    const when = (w: Record<string, unknown>) => (typeof w.date === 'string' && w.date ? w.date : '9999');
    works.sort((a, b) => when(a).localeCompare(when(b)) || String(a.title).localeCompare(String(b.title)));
    const brief = people.briefOf(id, sees);
    return {
      ...(brief ?? {
        id,
        name: r.name,
        native: r.native,
        kind: r.kind,
        roles: [],
        author: false,
        artist: false,
        works: ids.length,
        image: people.pictureOf(r),
      }),
      alt_names: d?.alt_names ?? [],
      description: d?.description ?? null,
      born: d?.born ?? null,
      died: d?.died ?? null,
      hometown: d?.hometown ?? null,
      years_active: d?.years_active ?? null,
      occupations: d?.occupations ?? [],
      company_type: d?.company_type ?? null,
      links: d?.links ?? [],
      works_total: d?.works_total ?? null,
      details: people.state(r),
      works,
    };
  });

  router.get('/api/people/:id/picture', 'media', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    personOr404(ctx.user, id);
    const img = await people.image(id, 'picture', sizeOf(ctx));
    if (!img) throw new HttpError(404, msg('No picture'));
    return sendKept(ctx, img);
  });

  router.get('/api/people/:id/art/:name', 'media', async (ctx) => {
    const id = int(ctx.params.id, 'id');
    if (!/^work-\d{1,3}$/.test(ctx.params.name)) throw new HttpError(404, msg('No such picture'));
    personOr404(ctx.user, id);
    const img = await people.image(id, ctx.params.name, sizeOf(ctx));
    if (!img) throw new HttpError(404, msg('No such picture'));
    return sendKept(ctx, img);
  });
}
