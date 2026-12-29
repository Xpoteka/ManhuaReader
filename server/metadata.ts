/**
 * Metadata for the series in the library, fetched by ManhuaReader itself (1.0.0): AniList (banner,
 * cover, cast, staff, ranked tags, score, related series, links), MangaUpdates (description, genres,
 * categories, authors, publishers, rating, status) and MangaDex (cover, links between the sites).
 *
 * Which entry a series is: an admin's pick, else the ids in the folder's manhua.json (ManhuaScraper),
 * else a title search on MangaUpdates and AniList that must score at least AUTO_LINK. Series with no
 * sure match wait in Settings › Library › Needs a match, with the candidates found.
 *
 * Runs in the background, a few requests a second at most, and never blocks reading. A series opened
 * in the app jumps the queue. Details are read again after a week. Pictures are fetched on first use
 * and kept in <data>/artwork.
 */
import { join } from 'node:path';

import { ArtStore, artVersion, type Kept, type PictureSize, sizedUrl, sizesHint } from './artwork.ts';
import { type Db, nowIso } from './db.ts';
import { isLanguage } from './i18n.ts';
import { sidecarIds, type Library, type MetaFacts, type MetaSource, type SeriesIds } from './library.ts';
import { AUTO_LINK, bestScore, searchTerms } from './matching.ts';
import { Throttle, type Ticket, type Urgency } from './pace.ts';

export { artVersion };

export type MetadataUrls = { anilist: string; mangaupdates: string; mangadex: string };
export const DEFAULT_META_URLS: MetadataUrls = {
  anilist: 'https://graphql.anilist.co',
  mangaupdates: 'https://api.mangaupdates.com/v1',
  mangadex: 'https://api.mangadex.org',
};

const DETAILS_DAYS = 7;
const RETRY_HOURS = 12;
const ADULT_GENRES = new Set(['adult', 'hentai', 'smut', 'pornographic', 'erotica', '18+', 'r18', 'r-18']);
const COUNTRIES: Record<string, string[]> = { manhwa: ['KR'], manhua: ['CN', 'TW', 'HK'], manga: ['JP'] };

const MEDIA_FIELDS = `
  id idMal siteUrl isAdult format countryOfOrigin volumes status synonyms
  title { romaji english native }
  description(asHtml: false)
  genres
  bannerImage coverImage { extraLarge color }
  averageScore popularity favourites
  startDate { year month day } endDate { year month day }
  tags { name rank category isMediaSpoiler isGeneralSpoiler isAdult description }
  characters(sort: [ROLE, RELEVANCE, ID], perPage: 25) { edges { role node { id name { full native } image { large } siteUrl } } }
  staff(sort: [RELEVANCE, ID], perPage: 25) { edges { role node { id name { full native alternative } image { large } siteUrl } } }
  relations { edges { relationType node { id type format isAdult siteUrl title { romaji english } coverImage { large } } } }
  externalLinks { site url type language }
`;
const MEDIA_QUERY = `query ($id: Int, $mal: Int) { Media(id: $id, idMal: $mal, type: MANGA) {${MEDIA_FIELDS}} }`;
const SEARCH_QUERY = `query ($q: String) { Page(perPage: 10) { media(search: $q, type: MANGA) {
  id idMal format countryOfOrigin isAdult synonyms title { romaji english native } startDate { year } coverImage { large } } } }`;

/** Someone in a series' cast or staff. `anilist_id` (staff only) and `mangaupdates_id` since 1.8.0. */
type Person = {
  name: string;
  native: string | null;
  role: string | null;
  image: string | null;
  url: string | null;
  anilist_id?: number | null;
  mangaupdates_id?: number | null;
  /** Other names AniList knows them by (staff only, 1.8.0): "DUBU" for Seong-Rak Jang. */
  alt?: string[];
};
/** An author or artist as MangaUpdates lists them, with its id there (1.8.0). */
export type MuAuthor = { name: string; mangaupdates_id: number | null; type: 'Author' | 'Artist'; url: string | null };
/** Bumped when MetaData gains fields worth fetching again for every series (1.8.0: people's ids). */
export const META_VERSION = 3;
/** Whether data of version `v` is looked up again: v3 only adds MangaDex's descriptions, so only for series MangaDex knows. */
const stale = (v: number, onMangaDex: boolean) => v < 2 || (v < META_VERSION && onMangaDex);
type Relation = {
  relation: string;
  anilist_id: number | null;
  mangaupdates_id: number | null;
  title: string | null;
  type: string | null;
  format: string | null;
  image: string | null;
  url: string | null;
  adult: boolean;
};
type Tag = { name: string; rank: number | null; category: string | null; spoiler: boolean; description: string | null; adult: boolean };
export type MetaTagSummary = { name: string; adult: boolean; spoiler: boolean; rank: number | null };

/** Compact per-series metadata kept in memory for library lists, search, and For You (full MetaData loads lazily). */
export type MetaSummary = {
  v?: number;
  title: string | null;
  alt_titles: string[];
  genres: string[];
  status: string | null;
  type: string | null;
  year: string | null;
  latest_chapter: number | null;
  poster_url: string | null;
  start_date: string | null;
  popularity: number | null;
  adult: boolean;
  tags: MetaTagSummary[];
};

function summarizeMeta(d: MetaData): MetaSummary {
  return {
    v: d.v,
    title: d.title ?? null,
    alt_titles: d.alt_titles ?? [],
    genres: d.genres ?? [],
    status: d.status ?? null,
    type: d.type ?? null,
    year: d.year ?? null,
    latest_chapter: d.latest_chapter ?? null,
    poster_url: d.poster_url ?? null,
    start_date: d.start_date ?? null,
    popularity: d.popularity ?? null,
    adult: !!d.adult,
    tags: (d.tags ?? []).map((t) => ({ name: t.name, adult: !!t.adult, spoiler: !!t.spoiler, rank: t.rank ?? null })),
  };
}

function parseSummary(raw: string | null): MetaSummary | null {
  if (!raw) return null;
  try {
    return summarizeMeta(JSON.parse(raw) as MetaData);
  } catch {
    return null;
  }
}

/** MangaDex's descriptions in the app's other languages, keyed like the app's languages ('pt-br' becomes 'pt'). */
export function otherDescriptions(byLang: unknown): Record<string, string> | undefined {
  if (!byLang || typeof byLang !== 'object') return undefined;
  const out: Record<string, string> = {};
  for (const [code, text] of Object.entries(byLang as Record<string, unknown>)) {
    const lang = code.toLowerCase().split('-')[0];
    const clean = typeof text === 'string' ? cleanText(text) : null;
    if (lang === 'en' || !isLanguage(lang) || !clean || (out[lang] && code.includes('-'))) continue;
    out[lang] = clean;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Everything fetched for one series (series_meta.data). */
export type MetaData = {
  /** META_VERSION when it was fetched; missing before 1.8.0. */
  v?: number;
  title: string | null;
  alt_titles: string[];
  description: string | null;
  /** The description in other languages, by language code, where MangaDex has one (META_VERSION 3, 1.25.1). */
  descriptions?: Record<string, string>;
  authors: string[];
  artists: string[];
  genres: string[];
  status: string | null;
  type: string | null;
  year: string | null;
  latest_chapter: number | null;
  url: string | null;
  poster_url: string | null;
  banner_url: string | null;
  color: string | null;
  score: number | null;
  rating: number | null;
  popularity: number | null;
  favourites: number | null;
  start_date: string | null;
  end_date: string | null;
  volumes: number | null;
  publishers: { name: string; type: string | null; mangaupdates_id?: number | null; url?: string | null }[];
  /** MangaUpdates' authors and artists with their ids (1.8.0). */
  mu_authors?: MuAuthor[];
  tags: Tag[];
  characters: Person[];
  staff: Person[];
  relations: Relation[];
  links: { site: string; url: string; type: string | null }[];
  adult: boolean;
};

export type Candidate = {
  site: 'anilist' | 'mangaupdates';
  id: number;
  title: string;
  alt_titles: string[];
  year: string | null;
  type: string | null;
  cover: string | null;
  adult: boolean;
  score: number;
  url: string;
};

type MetaRow = {
  series_id: number;
  anilist_id: number | null;
  mal_id: number | null;
  mangadex_id: string | null;
  mangaupdates_id: number | null;
  matched_by: string | null;
  manual: number;
  adult_override: number | null;
  fetched_at: string | null;
  error: string | null;
  summary: MetaSummary | null;
};

type MetaDbRow = Omit<MetaRow, 'summary'> & { data: string | null };

/** Full parsed MetaData kept in memory for recently opened series pages (LRU). */
const PARSED_MAX = 64;

type Ids = SeriesIds['ids'];

// ---------------------------------------------------------------------- parsing

function dateOf(d: { year?: number | null; month?: number | null; day?: number | null } | null | undefined): string | null {
  if (!d?.year) return null;
  let out = String(d.year).padStart(4, '0');
  if (d.month) {
    out += `-${String(d.month).padStart(2, '0')}`;
    if (d.day) out += `-${String(d.day).padStart(2, '0')}`;
  }
  return out;
}

function picture(url: string | null | undefined): string | null {
  return !url || /\/default\.(?:jpe?g|png)$/.test(url) ? null : url;
}

function words(v: string | null | undefined): string | null {
  return v
    ? v
        .replace(/_/g, ' ')
        .toLowerCase()
        .replace(/^./, (c) => c.toUpperCase())
    : null;
}

export function cleanText(value: string | null | undefined): string | null {
  if (!value) return null;
  let t = value.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
  t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|__/g, '');
  t = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  t = t.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" })[e] ?? _);
  return t.trim() || null;
}

type AniMedia = Record<string, any>;

function parseAnilist(m: AniMedia) {
  const cover = m.coverImage ?? {};
  const tags: Tag[] = (m.tags ?? [])
    .filter((t: AniMedia) => t?.name)
    .map((t: AniMedia) => ({
      name: t.name,
      rank: t.rank ?? null,
      category: t.category ?? null,
      spoiler: !!(t.isMediaSpoiler || t.isGeneralSpoiler),
      description: t.description ?? null,
      adult: !!t.isAdult,
    }))
    .sort((a: Tag, b: Tag) => (b.rank ?? 0) - (a.rank ?? 0));
  const person = (e: AniMedia, staff: boolean): Person | null => {
    const n = e?.node ?? {};
    const name = n.name?.full;
    if (!name) return null;
    const role = typeof e.role === 'string' && e.role === e.role.toUpperCase() ? words(e.role) : (e.role ?? null);
    const out: Person = { name, native: n.name?.native ?? null, role, image: picture(n.image?.large), url: n.siteUrl ?? null };
    if (staff && Number.isInteger(n.id)) out.anilist_id = n.id;
    if (staff && Array.isArray(n.name?.alternative) && n.name.alternative.length) out.alt = n.name.alternative.filter((x: unknown) => typeof x === 'string' && x);
    return out;
  };
  const relations: Relation[] = (m.relations?.edges ?? [])
    .filter((e: AniMedia) => e?.node?.id)
    .map((e: AniMedia) => ({
      relation: words(e.relationType) ?? 'Related',
      anilist_id: e.node.id,
      mangaupdates_id: null,
      title: e.node.title?.english ?? e.node.title?.romaji ?? null,
      type: words(e.node.type),
      format: e.node.format ? String(e.node.format).replace(/_/g, ' ') : null,
      image: picture(e.node.coverImage?.large),
      url: e.node.siteUrl ?? null,
      adult: !!e.node.isAdult,
    }));
  const t = m.title ?? {};
  return {
    id: m.id as number,
    mal: (m.idMal as number | null) ?? null,
    title: (t.english || t.romaji || null) as string | null,
    alt: [t.english, t.romaji, t.native, ...(m.synonyms ?? [])].filter((x): x is string => typeof x === 'string' && !!x),
    description: cleanText(m.description),
    genres: (m.genres ?? []) as string[],
    status:
      ({ FINISHED: 'completed', RELEASING: 'ongoing', HIATUS: 'hiatus', CANCELLED: 'cancelled', NOT_YET_RELEASED: 'ongoing' } as Record<string, string>)[
        m.status
      ] ?? null,
    type: ({ KR: 'Manhwa', CN: 'Manhua', TW: 'Manhua', HK: 'Manhua', JP: 'Manga' } as Record<string, string>)[m.countryOfOrigin] ?? null,
    poster: (cover.extraLarge as string) || null,
    banner: (m.bannerImage as string) || null,
    color: (cover.color as string) || null,
    score: (m.averageScore as number) ?? null,
    popularity: (m.popularity as number) ?? null,
    favourites: (m.favourites as number) ?? null,
    start: dateOf(m.startDate),
    end: dateOf(m.endDate),
    volumes: (m.volumes as number) ?? null,
    tags,
    characters: (m.characters?.edges ?? []).map((e: AniMedia) => person(e, false)).filter(Boolean) as Person[],
    staff: (m.staff?.edges ?? []).map((e: AniMedia) => person(e, true)).filter(Boolean) as Person[],
    relations,
    links: (m.externalLinks ?? [])
      .filter((x: AniMedia) => x?.site && x?.url)
      .map((x: AniMedia) => ({ site: x.site, url: x.url, type: x.type ? String(x.type).toLowerCase() : null })),
    adult: !!m.isAdult,
    url: (m.siteUrl as string) ?? `https://anilist.co/manga/${m.id}`,
  };
}

function muStatus(text: string | null | undefined, completed: boolean | null | undefined): string | null {
  const t = (text ?? '').toLowerCase();
  if (completed) return 'completed';
  if (t.includes('hiatus')) return 'hiatus';
  if (t.includes('complete')) return 'completed';
  if (/cancel|dropped|discontinued|axed/.test(t)) return 'cancelled';
  if (t.includes('ongoing')) return 'ongoing';
  return null;
}

function parseMangaUpdates(r: AniMedia) {
  const authors = (r.authors ?? []).filter((a: AniMedia) => a.type === 'Author' && a.name).map((a: AniMedia) => a.name as string);
  const artists = (r.authors ?? []).filter((a: AniMedia) => a.type === 'Artist' && a.name).map((a: AniMedia) => a.name as string);
  const cats = (r.categories ?? []).filter((c: AniMedia) => c?.category);
  const voted = cats.filter((c: AniMedia) => (c.votes ?? 0) > 0).sort((a: AniMedia, b: AniMedia) => (b.votes ?? 0) - (a.votes ?? 0));
  const tags = [...new Set(((voted.length ? voted : cats.slice(0, 10)) as AniMedia[]).map((c) => cleanText(c.category)).filter(Boolean))].slice(
    0,
    25,
  ) as string[];
  const genres = (r.genres ?? []).map((g: AniMedia) => g.genre).filter(Boolean) as string[];
  const bayes = Number(r.bayesian_rating ?? 0);
  const credits: MuAuthor[] = (r.authors ?? [])
    .filter((a: AniMedia) => (a.type === 'Author' || a.type === 'Artist') && a.name)
    .map((a: AniMedia) => ({ name: a.name as string, mangaupdates_id: Number(a.author_id) || null, type: a.type, url: (a.url as string) || null }));
  return {
    credits,
    id: Number(r.series_id),
    title: cleanText(r.title),
    alt: (r.associated ?? []).map((a: AniMedia) => cleanText(a.title)).filter(Boolean) as string[],
    description: cleanText(r.description),
    authors: [...new Set(authors)] as string[],
    artists: [...new Set(artists)] as string[],
    genres,
    tags,
    status: muStatus(r.status, r.completed),
    type: (r.type as string) || null,
    year: r.year ? String(r.year) : null,
    latest: Number(r.latest_chapter) || null,
    rating: bayes && (r.rating_votes ?? 0) > 0 ? Math.round(bayes * 100) / 100 : null,
    publishers: (r.publishers ?? [])
      .filter((p: AniMedia) => p.publisher_name)
      .map((p: AniMedia) => ({
        name: p.publisher_name as string,
        type: (p.type as string) || null,
        mangaupdates_id: Number(p.publisher_id) || null,
        url: (p.url as string) || null,
      })),
    related: (r.related_series ?? [])
      .filter((x: AniMedia) => x.related_series_id)
      .map((x: AniMedia) => ({
        relation: x.relation_type || 'Related',
        mangaupdates_id: Number(x.related_series_id),
        title: cleanText(x.related_series_name),
        url: x.related_series_url ?? null,
      })) as {
      relation: string;
      mangaupdates_id: number;
      title: string | null;
      url: string | null;
    }[],
    image: (r.image?.url?.original as string) || (r.image?.url?.thumb as string) || null,
    url: (r.url as string) || null,
    adult: genres.some((g) => ADULT_GENRES.has(g.toLowerCase())),
  };
}

/** MangaDex keeps the MangaUpdates id in base 36 ("6z1uqw7"); old numeric ids are another numbering. */
export function mangaupdatesId(value: unknown): number | null {
  const s = String(value ?? '').trim();
  if (!/^[0-9a-z]{6,8}$/.test(s) || /^\d+$/.test(s)) return null;
  return parseInt(s, 36);
}

// ---------------------------------------------------------------------- the service

export type MetadataOptions = {
  db: Db;
  library: Library;
  dataDir: string;
  urls?: MetadataUrls;
  /** Gaps between requests (ms); the tests use 0. */
  gaps?: { anilist: number; mangaupdates: number; mangadex: number };
  /** Where pictures are kept (one store for the whole server); its own by default. */
  art?: ArtStore;
  /** Run the background queue (off in tests that drive it by hand). */
  background?: boolean;
};

export class Metadata implements MetaSource {
  db: Db;
  library: Library;
  urls: MetadataUrls;
  art: ArtStore;
  /** The pause between two requests to each site at the steady pace (ms; 0 in the tests). */
  gaps: { anilist: number; mangaupdates: number; mangadex: number };
  /** When each site last said "too many requests". */
  private slowed: Partial<Record<keyof MetadataUrls, number>> = {};
  private rows = new Map<number, MetaRow>();
  private parsed = new Map<number, MetaData | null>();
  /** The library's version when every row was read last. */
  private scanned = -1;
  private gen = 0;
  private wanted: number[] = [];
  private running: Promise<void> | null = null;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private throttles: Record<keyof MetadataUrls, Throttle>;
  /** How urgent the look-up in hand is: a series somebody opened goes ahead of the queue's own work. */
  private mood: Urgency = 'idle';
  enabled: () => boolean;
  private background: boolean;
  /** Called after a series' details were stored (people.ts indexes its credits). */
  onStored: ((seriesId: number) => void) | null = null;

  constructor(opts: MetadataOptions & { enabled?: () => boolean }) {
    this.db = opts.db;
    this.library = opts.library;
    this.urls = opts.urls ?? DEFAULT_META_URLS;
    this.art = opts.art ?? new ArtStore(join(opts.dataDir, 'artwork'));
    // AniList allows 30 requests a minute: 5 at once and one more every 2.6 s stay under it (pace.ts)
    const gaps = opts.gaps ?? { anilist: 2_600, mangaupdates: 1_100, mangadex: 300 };
    this.gaps = gaps;
    this.throttles = { anilist: new Throttle(gaps.anilist, 5, 2), mangaupdates: new Throttle(gaps.mangaupdates, 4, 2), mangadex: new Throttle(gaps.mangadex, 3) };
    this.enabled = opts.enabled ?? (() => true);
    this.reload();
    opts.library.meta = this;
    this.background = !!opts.background;
    if (this.background) this.schedule(5_000);
  }

  /** Reads the stored rows again: only that of `seriesId`, unless a scan may have moved or removed others since. */
  private reload(seriesId?: number, freshData?: MetaData): void {
    const toLite = (r: MetaDbRow, preParsed?: MetaData): MetaRow => ({
      series_id: r.series_id,
      anilist_id: r.anilist_id,
      mal_id: r.mal_id,
      mangadex_id: r.mangadex_id,
      mangaupdates_id: r.mangaupdates_id,
      matched_by: r.matched_by,
      manual: r.manual,
      adult_override: r.adult_override,
      fetched_at: r.fetched_at,
      error: r.error,
      summary: preParsed ? summarizeMeta(preParsed) : parseSummary(r.data),
    });
    const cols = 'series_id, anilist_id, mal_id, mangadex_id, mangaupdates_id, matched_by, manual, adult_override, data, fetched_at, error';
    const scanned = this.library.version();
    if (seriesId === undefined || scanned !== this.scanned) {
      const next = new Map<number, MetaRow>();
      // Iterate row by row so large JSON data/candidates strings are never held in memory for the whole library.
      for (const r of this.db.prepare(`SELECT ${cols} FROM series_meta`).iterate() as Iterable<MetaDbRow>) {
        next.set(r.series_id, toLite(r));
      }
      this.rows = next;
      this.parsed.clear();
      this.scanned = scanned;
    } else {
      const row = this.db.prepare(`SELECT ${cols} FROM series_meta WHERE series_id = ?`).get(seriesId) as MetaDbRow | undefined;
      if (row) this.rows.set(seriesId, toLite(row, freshData));
      else this.rows.delete(seriesId);
      if (freshData) this.remember(seriesId, freshData);
      else this.parsed.delete(seriesId);
    }
    this.gen++;
  }

  private remember(seriesId: number, d: MetaData | null): void {
    this.parsed.delete(seriesId);
    this.parsed.set(seriesId, d);
    while (this.parsed.size > PARSED_MAX) this.parsed.delete(this.parsed.keys().next().value!);
  }

  version(): number {
    return this.gen;
  }

  row(seriesId: number): MetaRow | null {
    return this.rows.get(seriesId) ?? null;
  }

  /** Lightweight summary kept in memory for list views, tags, search, and For You (zero SQLite/JSON overhead). */
  summary(seriesId: number): MetaSummary | null {
    return this.rows.get(seriesId)?.summary ?? null;
  }

  hasData(seriesId: number): boolean {
    return !!this.rows.get(seriesId)?.summary;
  }

  /** Full parsed MetaData for a series page, loaded lazily from SQLite and held in a bounded LRU cache. */
  data(seriesId: number): MetaData | null {
    if (this.parsed.has(seriesId)) {
      const d = this.parsed.get(seriesId) ?? null;
      this.remember(seriesId, d);
      return d;
    }
    if (!this.rows.get(seriesId)?.summary) return null;
    const raw = (this.db.prepare('SELECT data FROM series_meta WHERE series_id = ?').get(seriesId) as { data: string | null } | undefined)?.data;
    let d: MetaData | null = null;
    try {
      d = raw ? (JSON.parse(raw) as MetaData) : null;
    } catch {
      d = null;
    }
    this.remember(seriesId, d);
    return d;
  }

  facts(seriesId: number): MetaFacts | null {
    const r = this.rows.get(seriesId);
    if (!r) return null;
    const d = r.summary;
    return {
      ids: { anilist: r.anilist_id, mal: r.mal_id, mangadex: r.mangadex_id, mangaupdates: r.mangaupdates_id },
      adult: d ? d.adult : null,
      adult_override: r.adult_override === null ? null : !!r.adult_override,
      poster: d?.poster_url ? artPath(seriesId, 'poster', d.poster_url) : null,
      status: d?.status ?? null,
      type: d?.type ?? null,
      year: d?.year ?? null,
      genres: d?.genres ?? [],
      alt_titles: d ? [...(d.title ? [d.title] : []), ...d.alt_titles] : [],
      latest_chapter: d?.latest_chapter ?? null,
      title: d?.title ?? null,
    };
  }

  /** "pending" until the first look-up of a series is done; "off" when metadata is turned off. */
  state(seriesId: number): 'ready' | 'pending' | 'off' {
    if (!this.enabled()) return 'off';
    return this.rows.get(seriesId)?.fetched_at ? 'ready' : 'pending';
  }

  // ------------------------------------------------------------------ HTTP

  /**
   * One request to a site, in its turn (pace.ts). `who`: how urgent it is ("now": somebody is waiting for
   * it); by default the look-up queue's own pace. A site that says "too many requests" is left alone for
   * as long as it asks, and the request is tried once more after that.
   */
  async call(site: keyof MetadataUrls, path: string, init: RequestInit = {}, who?: Urgency | Ticket): Promise<AniMedia | null> {
    const ticket: Ticket = typeof who === 'object' ? who : { urgency: who ?? this.mood };
    for (let attempt = 0; ; attempt++) {
      await this.throttles[site].wait(ticket);
      let res: Response;
      try {
        res = await fetch(`${this.urls[site]}${path}`, {
          ...init,
          headers: { Accept: 'application/json', 'User-Agent': 'ManhuaReader (self-hosted reader)', ...(init.headers ?? {}) },
          signal: AbortSignal.timeout(30_000),
        });
      } catch (e) {
        throw new Error(`${site}: can't reach it (${(e as Error).message})`);
      }
      if (res.status === 404) return null;
      if (res.status === 429) {
        const after = Number(res.headers.get('retry-after'));
        const ms = Number.isFinite(after) && after > 0 ? Math.min(after, 120) * 1000 : 60_000;
        this.throttles[site].pause(ms);
        // (said once a pause: every request that was on its way gets the same answer)
        if (Date.now() - (this.slowed[site] ?? 0) > 10_000) console.warn(`${site}: asked to slow down, nothing is asked of it for ${Math.round(ms / 1000)} s`);
        this.slowed[site] = Date.now();
        if (attempt === 0) continue; // once more, when the site takes requests again
        throw new Error(`${site}: too many requests, trying later`);
      }
      const left = res.headers.get('x-ratelimit-remaining');
      if (left !== null) this.throttles[site].observe(Number(left));
      if (!res.ok) throw new Error(`${site}: answered ${res.status}`);
      return (await res.json()) as AniMedia;
    }
  }

  async anilist(query: string, variables: Record<string, unknown>, who?: Urgency | Ticket): Promise<AniMedia | null> {
    const body = await this.call(
      'anilist',
      '',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
      },
      who,
    );
    if (body?.errors?.length && !Object.values(body.data ?? {}).some((v) => v != null)) {
      if (body.errors.some((e: AniMedia) => e.status === 404)) return null;
      throw new Error(`anilist: ${body.errors[0]?.message ?? 'error'}`);
    }
    return body?.data ?? null;
  }

  /** A ticket became more urgent (somebody opened the page it is for): the lines are looked at again. */
  nudge(): void {
    for (const t of Object.values(this.throttles)) t.nudge();
  }

  private async anilistMedia(ids: { id?: number | null; mal?: number | null }): Promise<AniMedia | null> {
    if (ids.id) return (await this.anilist(MEDIA_QUERY, { id: ids.id }))?.Media ?? null;
    if (ids.mal) return (await this.anilist(MEDIA_QUERY, { mal: ids.mal }))?.Media ?? null;
    return null;
  }

  private async mangaupdates(id: number): Promise<AniMedia | null> {
    return this.call('mangaupdates', `/series/${id}`);
  }

  private async mangadex(id: string): Promise<AniMedia | null> {
    return (await this.call('mangadex', `/manga/${id}?includes[]=cover_art`))?.data ?? null;
  }

  /** Search results from MangaUpdates and AniList, best first, scored against these names. */
  async search(query: string, names: string[] = [query], facts: { type?: string | null; year?: string | null } = {}): Promise<Candidate[]> {
    const out: Candidate[] = [];
    const [mu, al] = await Promise.allSettled([
      this.call('mangaupdates', '/series/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ search: query, perpage: 10 }),
      }),
      this.anilist(SEARCH_QUERY, { q: query }),
    ]);
    if (mu.status === 'fulfilled') {
      for (const hit of mu.value?.results ?? []) {
        const r = hit.record;
        if (!r?.series_id) continue;
        const p = parseMangaUpdates(r);
        const hitTitle = cleanText(hit.hit_title);
        const alts = [...new Set([...(hitTitle && hitTitle !== p.title ? [hitTitle] : []), ...p.alt])];
        out.push({
          site: 'mangaupdates',
          id: p.id,
          title: p.title ?? String(p.id),
          alt_titles: alts,
          year: p.year,
          type: p.type,
          cover: p.image,
          adult: p.adult,
          score: bestScore(names, [p.title, ...alts]),
          url: p.url ?? `https://www.mangaupdates.com/series.html?id=${p.id}`,
        });
      }
    }
    if (al.status === 'fulfilled') {
      for (const m of al.value?.Page?.media ?? []) {
        if (m.format === 'NOVEL') continue;
        const t = m.title ?? {};
        const titles = [t.english, t.romaji, t.native, ...(m.synonyms ?? [])].filter(Boolean) as string[];
        let score = bestScore(names, titles);
        const countries = COUNTRIES[(facts.type ?? '').toLowerCase()];
        if (countries && m.countryOfOrigin && !countries.includes(m.countryOfOrigin)) score -= 0.15;
        const started = m.startDate?.year;
        if (facts.year && /^\d{4}/.test(facts.year) && started && Math.abs(Number(facts.year.slice(0, 4)) - started) > 1) score -= 0.15;
        out.push({
          site: 'anilist',
          id: m.id,
          title: t.english || t.romaji || String(m.id),
          alt_titles: titles,
          year: started ? String(started) : null,
          type: ({ KR: 'Manhwa', CN: 'Manhua', TW: 'Manhua', JP: 'Manga' } as Record<string, string>)[m.countryOfOrigin] ?? null,
          cover: m.coverImage?.large ?? null,
          adult: !!m.isAdult,
          score,
          url: `https://anilist.co/manga/${m.id}`,
        });
      }
    }
    if (mu.status === 'rejected' && al.status === 'rejected') throw mu.reason;
    return out.sort((a, b) => b.score - a.score);
  }

  // ------------------------------------------------------------------ one series

  /** Look a series up (ids, then details) and store what was found. */
  async refresh(seriesId: number): Promise<void> {
    const s = this.library.seriesById(seriesId);
    const files = this.library.seriesFiles(seriesId);
    if (!s || !files) return;
    const old = this.rows.get(seriesId) ?? null;
    const errors: string[] = [];
    let ids: Ids = { anilist: null, mal: null, mangadex: null, mangaupdates: null };
    let matchedBy: string;
    let candidates: Candidate[] | null = null;
    if (old?.manual) {
      ids = { anilist: old.anilist_id, mal: old.mal_id, mangadex: old.mangadex_id, mangaupdates: old.mangaupdates_id };
      matchedBy = 'manual';
    } else {
      ids = sidecarIds(files.sidecar);
      matchedBy = 'sidecar';
      if (!ids.anilist && !ids.mal && !ids.mangadex && !ids.mangaupdates) {
        matchedBy = 'search';
        const names = [s.title, ...(files.sidecar?.alt_titles ?? []), files.comic?.series, files.comic?.localized].filter((x): x is string => !!x);
        try {
          const found: Candidate[] = [];
          for (const term of searchTerms(s.title, names.slice(1))) {
            found.push(...(await this.search(term, names, { type: s.type, year: s.year })));
            if (found.some((c) => c.score >= AUTO_LINK)) break;
          }
          const best = new Map<string, Candidate>();
          for (const c of found.sort((a, b) => b.score - a.score)) if (!best.has(`${c.site}:${c.id}`)) best.set(`${c.site}:${c.id}`, c);
          const ranked = [...best.values()];
          const mu = ranked.find((c) => c.site === 'mangaupdates' && c.score >= AUTO_LINK);
          const al = ranked.find((c) => c.site === 'anilist' && c.score >= AUTO_LINK);
          if (mu) ids.mangaupdates = mu.id;
          if (al) ids.anilist = al.id;
          if (!mu && !al) {
            matchedBy = 'none';
            candidates = ranked.slice(0, 8);
          }
        } catch (e) {
          errors.push((e as Error).message);
          matchedBy = 'none';
        }
      }
    }
    // Details, filling in ids the sites know about each other.
    let md: AniMedia | null = null;
    let al: ReturnType<typeof parseAnilist> | null = null;
    let mu: ReturnType<typeof parseMangaUpdates> | null = null;
    if (ids.mangadex) {
      try {
        md = await this.mangadex(ids.mangadex);
        const links = md?.attributes?.links ?? {};
        ids.anilist ??= Number(links.al) || null;
        ids.mal ??= Number(links.mal) || null;
        ids.mangaupdates ??= mangaupdatesId(links.mu);
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    if (ids.anilist || ids.mal) {
      try {
        const m = await this.anilistMedia({ id: ids.anilist, mal: ids.anilist ? null : ids.mal });
        if (m) {
          al = parseAnilist(m);
          ids.anilist = al.id;
          ids.mal ??= al.mal;
        }
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    if (ids.mangaupdates) {
      try {
        const r = await this.mangaupdates(ids.mangaupdates);
        if (r?.series_id) mu = parseMangaUpdates(r);
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    const previous = this.data(seriesId);
    const failed = errors.length > 0 && !al && !mu && !md;
    const data = failed && previous ? previous : this.compose(ids, al, mu, md, files.sidecar?.alt_titles ?? []);
    this.db
      .prepare(
        `INSERT INTO series_meta (series_id, anilist_id, mal_id, mangadex_id, mangaupdates_id, matched_by, manual, adult_override, data, candidates, fetched_at, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(series_id) DO UPDATE SET anilist_id = excluded.anilist_id, mal_id = excluded.mal_id, mangadex_id = excluded.mangadex_id,
           mangaupdates_id = excluded.mangaupdates_id, matched_by = excluded.matched_by, data = excluded.data, candidates = excluded.candidates,
           fetched_at = excluded.fetched_at, error = excluded.error`,
      )
      .run(
        seriesId,
        ids.anilist,
        ids.mal,
        ids.mangadex,
        ids.mangaupdates,
        matchedBy,
        old?.manual ?? 0,
        old?.adult_override ?? null,
        JSON.stringify(data),
        candidates ? JSON.stringify(candidates) : null,
        nowIso(),
        errors.join('; ').slice(0, 1000) || null,
      );
    this.reload(seriesId, data);
    this.onStored?.(seriesId);
    if (this.background) this.keepPictures(seriesId, false);
  }

  private compose(
    ids: Ids,
    al: ReturnType<typeof parseAnilist> | null,
    mu: ReturnType<typeof parseMangaUpdates> | null,
    md: AniMedia | null,
    sideAlts: string[],
  ): MetaData {
    const mdAttrs = md?.attributes ?? {};
    const mdCover = (md?.relationships ?? []).find((r: AniMedia) => r.type === 'cover_art' && r.attributes?.fileName);
    const mdPoster = md && mdCover ? `https://uploads.mangadex.org/covers/${md.id}/${mdCover.attributes.fileName}.512.jpg` : null;
    const mdTitles = [...Object.values(mdAttrs.title ?? {}), ...(mdAttrs.altTitles ?? []).flatMap((x: AniMedia) => Object.values(x))].filter(
      (x): x is string => typeof x === 'string',
    );
    const title = mu?.title ?? al?.title ?? (mdTitles[0] || null);
    const alt = [...new Set([...(mu?.alt ?? []), ...(al?.alt ?? []), ...mdTitles, ...sideAlts])].filter((t) => t && t !== title);
    const links = [
      ids.anilist ? { site: 'AniList', url: `https://anilist.co/manga/${ids.anilist}`, type: 'info' } : null,
      ids.mal ? { site: 'MyAnimeList', url: `https://myanimelist.net/manga/${ids.mal}`, type: 'info' } : null,
      ids.mangadex ? { site: 'MangaDex', url: `https://mangadex.org/title/${ids.mangadex}`, type: 'info' } : null,
      ids.mangaupdates ? { site: 'MangaUpdates', url: mu?.url ?? `https://www.mangaupdates.com/series.html?id=${ids.mangaupdates}`, type: 'info' } : null,
      ...(al?.links ?? []),
    ].filter((x): x is { site: string; url: string; type: string | null } => !!x);
    const relations: Relation[] = al?.relations.length
      ? al.relations
      : (mu?.related ?? []).map((r) => ({
          relation: r.relation,
          anilist_id: null,
          mangaupdates_id: r.mangaupdates_id,
          title: r.title,
          type: null,
          format: null,
          image: null,
          url: r.url,
          adult: false,
        }));
    const staff: Person[] = al?.staff.length
      ? al.staff
      : [
          ...(mu?.credits ?? []).map((a) => ({
            name: a.name,
            native: null,
            role: a.type === 'Author' ? 'Story' : 'Art',
            image: null,
            url: a.url,
            mangaupdates_id: a.mangaupdates_id,
          })),
        ];
    const tags: Tag[] = al?.tags.length
      ? al.tags
      : (mu?.tags ?? []).map((n) => ({ name: n, rank: null, category: null, spoiler: false, description: null, adult: false }));
    const mdAdult = ['erotica', 'pornographic'].includes(mdAttrs.contentRating);
    return {
      v: META_VERSION,
      title,
      alt_titles: alt,
      description: mu?.description ?? al?.description ?? cleanText(mdAttrs.description?.en),
      descriptions: otherDescriptions(mdAttrs.description),
      authors: mu?.authors ?? [],
      artists: mu?.artists ?? [],
      genres: mu?.genres.length ? mu.genres : (al?.genres ?? []),
      status: mu?.status ?? al?.status ?? (typeof mdAttrs.status === 'string' ? mdAttrs.status : null),
      type: mu?.type ?? al?.type ?? null,
      year: mu?.year ?? (al?.start ? al.start.slice(0, 4) : mdAttrs.year ? String(mdAttrs.year) : null),
      latest_chapter: mu?.latest ?? null,
      url: mu?.url ?? al?.url ?? null,
      poster_url: mdPoster ?? al?.poster ?? mu?.image ?? null,
      banner_url: al?.banner ?? null,
      color: al?.color ?? null,
      score: al?.score ?? null,
      rating: mu?.rating ?? null,
      popularity: al?.popularity ?? null,
      favourites: al?.favourites ?? null,
      start_date: al?.start ?? null,
      end_date: al?.end ?? null,
      volumes: al?.volumes ?? null,
      publishers: mu?.publishers ?? [],
      mu_authors: mu?.credits ?? [],
      tags,
      characters: al?.characters ?? [],
      staff,
      relations,
      links,
      adult: !!(al?.adult || mu?.adult || mdAdult),
    };
  }

  // ------------------------------------------------------------------ admin

  /** Use these entries for a series (an admin's pick), or none at all; look it up again. */
  async setMatch(seriesId: number, ids: Partial<Ids> | 'none' | 'auto'): Promise<void> {
    if (ids === 'auto') {
      this.db.prepare('UPDATE series_meta SET manual = 0 WHERE series_id = ?').run(seriesId);
    } else {
      const v = ids === 'none' ? {} : ids;
      this.db
        .prepare(
          `INSERT INTO series_meta (series_id, anilist_id, mal_id, mangadex_id, mangaupdates_id, matched_by, manual) VALUES (?, ?, ?, ?, ?, 'manual', 1)
           ON CONFLICT(series_id) DO UPDATE SET anilist_id = excluded.anilist_id, mal_id = excluded.mal_id, mangadex_id = excluded.mangadex_id,
             mangaupdates_id = excluded.mangaupdates_id, matched_by = 'manual', manual = 1`,
        )
        .run(seriesId, v.anilist ?? null, v.mal ?? null, v.mangadex ?? null, v.mangaupdates ?? null);
    }
    this.reload(seriesId);
    await this.refresh(seriesId);
  }

  setAdult(seriesId: number, adult: boolean | null): void {
    this.db
      .prepare(
        'INSERT INTO series_meta (series_id, adult_override) VALUES (?, ?) ON CONFLICT(series_id) DO UPDATE SET adult_override = excluded.adult_override',
      )
      .run(seriesId, adult === null ? null : adult ? 1 : 0);
    this.reload(seriesId);
  }

  /** Series without a sure match, with what was found for them. */
  unmatched(): { series_id: number; title: string; candidates: Candidate[]; error: string | null }[] {
    const out = [];
    const rows = this.db
      .prepare("SELECT series_id, candidates, error FROM series_meta WHERE matched_by = 'none' AND manual = 0")
      .all() as { series_id: number; candidates: string | null; error: string | null }[];
    for (const r of rows) {
      const s = this.library.seriesById(r.series_id);
      if (!s) continue;
      let candidates: Candidate[] = [];
      try {
        candidates = r.candidates ? (JSON.parse(r.candidates) as Candidate[]) : [];
      } catch {
        candidates = [];
      }
      out.push({ series_id: s.id, title: s.title, candidates, error: r.error });
    }
    return out.sort((a, b) => a.title.localeCompare(b.title));
  }

  counts(): { matched: number; unmatched: number; pending: number } {
    let matched = 0;
    let unmatched = 0;
    const all = this.library.allSeries();
    for (const s of all) {
      const r = this.rows.get(s.id);
      if (!r?.fetched_at) continue;
      if (r.matched_by === 'none' && !r.manual) unmatched++;
      else matched++;
    }
    return { matched, unmatched, pending: all.length - matched - unmatched };
  }

  // ------------------------------------------------------------------ the queue

  /** Look this series up soon (the app opened it). */
  want(seriesId: number): void {
    if (!this.enabled() || this.rows.get(seriesId)?.fetched_at) return;
    if (!this.wanted.includes(seriesId)) this.wanted.unshift(seriesId);
    this.schedule(0);
  }

  /** Series due for a look-up, those never looked up first. */
  due(): number[] {
    const now = Date.now();
    const out: { id: number; at: number }[] = [];
    for (const s of this.library.allSeries()) {
      const r = this.rows.get(s.id);
      if (!r?.fetched_at) {
        out.push({ id: s.id, at: 0 });
        continue;
      }
      const at = Date.parse(r.fetched_at);
      const wait = r.error ? RETRY_HOURS * 3_600_000 : DETAILS_DAYS * 86_400_000;
      if (now - at > wait) out.push({ id: s.id, at });
      // fetched by an older ManhuaReader: again, once, after the new series (1.8.0 keeps people's ids)
      else if (r.summary && !r.error && stale(r.summary.v ?? 1, !!r.mangadex_id)) out.push({ id: s.id, at: 1 });
    }
    return out.sort((a, b) => a.at - b.at).map((x) => x.id);
  }

  schedule(ms: number): void {
    if (this.stopped || !this.background) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), ms);
    this.timer.unref?.();
  }

  /** Works through the queue; then sleeps for an hour (or until new series show up). */
  run(): Promise<void> {
    if (this.running) return this.running;
    this.running = (async () => {
      try {
        while (!this.stopped && this.enabled()) {
          const asked = this.wanted.shift();
          const id = asked ?? this.due()[0];
          if (id === undefined) break;
          // a series somebody opened doesn't wait for the queue's gaps
          this.mood = asked === undefined ? 'idle' : 'soon';
          try {
            await this.refresh(id);
          } catch (e) {
            console.error(`Metadata for series ${id}:`, e);
            this.db
              .prepare(
                'INSERT INTO series_meta (series_id, fetched_at, error) VALUES (?, ?, ?) ON CONFLICT(series_id) DO UPDATE SET fetched_at = excluded.fetched_at, error = excluded.error',
              )
              .run(id, nowIso(), String((e as Error).message).slice(0, 1000));
            this.reload(id);
          }
        }
      } finally {
        this.mood = 'idle';
        this.running = null;
        this.schedule(3_600_000);
      }
    })();
    return this.running;
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  // ------------------------------------------------------------------ pictures

  /** The URL of a named picture: poster, banner, character-N, staff-N, relation-N. */
  imageUrl(seriesId: number, name: string): string | null {
    const d = this.data(seriesId);
    if (!d) return null;
    if (name === 'poster') return d.poster_url;
    if (name === 'banner') return d.banner_url;
    const m = /^(character|staff|relation)-(\d+)$/.exec(name);
    if (!m) return null;
    const list = m[1] === 'character' ? d.characters : m[1] === 'staff' ? d.staff : d.relations;
    return list[Number(m[2])]?.image ?? null;
  }

  /** A picture, fetched once and then served from <data>/artwork; `size`: the smaller copy the site has, when it has one. */
  async image(seriesId: number, name: string, size: PictureSize | null = null): Promise<Kept | null> {
    const url = this.imageUrl(seriesId, name);
    if (!url) return null;
    const small = size ? sizedUrl(url, size) : null;
    if (small) {
      try {
        return await this.art.get(String(seriesId), name, small);
      } catch {
        // the site has no smaller copy of this one after all: the picture itself
      }
    }
    return this.art.get(String(seriesId), name, url);
  }

  /**
   * Fetches a series' pictures ahead of time (1.13.0), with the smaller copies lists show, so nothing
   * waits for another site: its poster when its details are stored (`all` false: lists and timelines show
   * it), and the banner, cast, staff and related covers as well when somebody opens its page. A few at a
   * time; what is kept already costs nothing.
   */
  keepPictures(seriesId: number, all = true): void {
    const d = this.data(seriesId);
    if (!d || !this.enabled()) return;
    const folder = String(seriesId);
    const want: [string, string | null | undefined][] = [['poster', d.poster_url]];
    if (all) {
      want.push(
        ['banner', d.banner_url],
        ...d.characters.map((p, i): [string, string | null] => [`character-${i}`, p.image]),
        ...d.staff.map((p, i): [string, string | null] => [`staff-${i}`, p.image]),
        ...d.relations.map((r, i): [string, string | null] => [`relation-${i}`, r.image]),
      );
    }
    for (const [name, url] of want) {
      if (!url) continue;
      for (const u of [sizedUrl(url, 's'), name === 'poster' ? sizedUrl(url, 'm') : null, url]) if (u) void this.art.warm(folder, name, u);
    }
  }

  /** The rich part of a series page, in the shape the apps know (ManhuaScraper 2.2.0's). */
  /** The series' wide artwork, as a path to load it from; null: none. */
  bannerPath(seriesId: number): string | null {
    const url = this.data(seriesId)?.banner_url;
    return url ? artPath(seriesId, 'banner', url) : null;
  }

  detail(seriesId: number, lang = 'en') {
    const d = this.data(seriesId);
    const facts = new Map<number, number>();
    const byMu = new Map<number, number>();
    for (const [sid, r] of this.rows) {
      if (r.anilist_id) facts.set(r.anilist_id, sid);
      if (r.mangaupdates_id) byMu.set(r.mangaupdates_id, sid);
    }
    const files = this.library.seriesFiles(seriesId);
    const people = (kind: string, list: Person[]) => list.map((p, i) => ({ ...p, image: p.image ? artPath(seriesId, `${kind}-${i}`, p.image) : null }));
    return {
      description: d?.descriptions?.[lang] ?? d?.description ?? files?.comic?.summary ?? null,
      authors: d?.authors.length ? d.authors : splitNames(files?.comic?.writer),
      artists: d?.artists.length ? d.artists : splitNames(files?.comic?.penciller),
      alt_titles: d?.alt_titles ?? files?.sidecar?.alt_titles ?? [],
      url: d?.url ?? files?.comic?.web ?? null,
      banner: d?.banner_url ? artPath(seriesId, 'banner', d.banner_url) : null,
      color: d?.color ?? null,
      score: d?.score ?? null,
      rating: d?.rating ?? null,
      popularity: d?.popularity ?? null,
      favourites: d?.favourites ?? null,
      start_date: d?.start_date ?? null,
      end_date: d?.end_date ?? null,
      volumes: d?.volumes ?? null,
      publishers: d?.publishers ?? [],
      tags: d?.tags ?? [],
      characters: people('character', d?.characters ?? []),
      staff: d?.staff.length
        ? people('staff', d.staff)
        : [
            ...splitNames(files?.comic?.writer).map((n) => ({ name: n, native: null, role: 'Story', image: null, url: null })),
            ...splitNames(files?.comic?.penciller).map((n) => ({ name: n, native: null, role: 'Art', image: null, url: null })),
          ],
      relations: (d?.relations ?? []).map((r, i) => ({
        relation: r.relation,
        title: r.title,
        type: r.type,
        format: r.format,
        image: r.image ? artPath(seriesId, `relation-${i}`, r.image) : null,
        url: r.url,
        series_id: (r.anilist_id && facts.get(r.anilist_id)) || (r.mangaupdates_id && byMu.get(r.mangaupdates_id)) || null,
        adult: r.adult,
      })),
      links: d?.links ?? [],
      metadata: this.state(seriesId),
    };
  }
}

function splitNames(s: string | undefined): string[] {
  return (s ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

export function artPath(seriesId: number, name: string, url: string): string {
  return `/api/series/${seriesId}/art/${name}?v=${artVersion(url)}${sizesHint(url)}`;
}
