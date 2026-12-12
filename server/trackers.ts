/**
 * The list sites a reader can link: AniList and MyAnimeList. Both have a real "sign in with" page
 * (OAuth), so ManhuaReader never sees the reader's password there. MangaUpdates, Kitsu and MangaDex
 * only hand out tokens for a user name and password, so they are not offered.
 *
 * Each site is spoken to in its own words here; the rest of the server sees one shape:
 * statuses are `reading`, `planning`, `completed`, `paused` or `dropped`, scores go from 1 to 100
 * (null: not rated), progress is the number of the last chapter read.
 */
import { createHash, randomBytes } from 'node:crypto';

import { HttpError } from './http.ts';
import { msg } from './i18n.ts';

export type ServiceKey = 'anilist' | 'mal';
export const SERVICES: ServiceKey[] = ['anilist', 'mal'];
export const STATUSES = ['reading', 'planning', 'completed', 'paused', 'dropped'] as const;
export type Status = (typeof STATUSES)[number];

/**
 * The app registered on the site by an admin (Settings, List sites). `clientSecret` may be empty: AniList
 * then hands the token out itself on its pin page (implicit grant), MyAnimeList doesn't need one.
 */
export type ClientConfig = { clientId: string; clientSecret: string };
export type Tokens = { access_token: string; refresh_token: string | null; expires_at: string | null };
export type Account = { id: string; name: string };

/** A series as the site knows it, with the reader's entry on their list (status null: not on it). */
export type Remote = {
  remote_id: number;
  title: string;
  alt_titles: string[];
  cover: string | null;
  total_chapters: number | null;
  /** AniList knows the MyAnimeList id too. */
  mal_id?: number | null;
  /** 18+ on the site (AniList's isAdult, MyAnimeList's "nsfw: black"). */
  adult: boolean;
  status: Status | null;
  progress: number;
  score: number | null;
  /** Only for search results: year and format, to tell same-named series apart. */
  year?: number | null;
  format?: string | null;
};

export type Change = { status?: Status; progress?: number; score?: number | null };

/** Base addresses, so the tests can stand in for the sites. */
export type TrackerUrls = { anilistAuth: string; anilistApi: string; malAuth: string; malApi: string };
export const DEFAULT_URLS: TrackerUrls = {
  anilistAuth: 'https://anilist.co/api/v2/oauth',
  anilistApi: 'https://graphql.anilist.co',
  malAuth: 'https://myanimelist.net/v1/oauth2',
  malApi: 'https://api.myanimelist.net/v2',
};

export interface Service {
  key: ServiceKey;
  name: string;
  /** The site's own page that shows the code or token to copy, for servers it can't send readers back to (AniList only). */
  pinUrl: string | null;
  /** Where the reader is sent to allow ManhuaReader in. */
  authorizeUrl(c: ClientConfig, redirect: string, state: string, verifier: string): string;
  exchange(c: ClientConfig, code: string, redirect: string, verifier: string): Promise<Tokens>;
  /** A token the reader copied from the site (AniList's pin page): how long it lasts. */
  pasted(token: string): Tokens;
  /** A new access token from the refresh token (MyAnimeList's last a month); null when the site has none. */
  refresh(c: ClientConfig, refreshToken: string): Promise<Tokens | null>;
  me(token: string): Promise<Account>;
  /** Everything on the reader's manga list. */
  list(token: string, account: Account): Promise<Remote[]>;
  get(token: string, remoteId: number): Promise<Remote | null>;
  search(token: string, query: string): Promise<Remote[]>;
  save(token: string, remoteId: number, change: Change): Promise<Pick<Remote, 'status' | 'progress' | 'score'>>;
  /** Takes the series off the reader's list (nothing happens when it isn't on it). */
  remove(token: string, remoteId: number): Promise<void>;
  /** What the site keeps of a score of 1 to 100 (MyAnimeList only has whole points out of 10). */
  stored(score: number | null): number | null;
  url(remoteId: number): string;
}

/** Thrown when the site refused the token: the reader links the account again. */
export class Unauthorized extends Error {}

/** A random code for PKCE (43 to 128 characters). */
export function newVerifier(): string {
  return randomBytes(48).toString('base64url');
}

export function newState(): string {
  return createHash('sha256').update(randomBytes(32)).digest('base64url');
}

async function call(url: string, init: RequestInit & { what: string; keep401?: boolean }): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000), redirect: 'error' });
    } catch {
      throw new HttpError(502, msg('Can\'t reach {what}', { what: init.what }));
    }
    if (res.status === 401 && !init.keep401) throw new Unauthorized(`${init.what} refused the sign-in`);
    // AniList allows 30 to 90 calls a minute: wait as long as it says, once or twice.
    if (res.status === 429 && attempt < 2) {
      const wait = Math.min(65, Number(res.headers.get('retry-after')) || 5);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    return res;
  }
}

async function failure(res: Response, what: string, status = 502): Promise<HttpError> {
  let detail = '';
  try {
    const body = (await res.json()) as { message?: string; error?: string; error_description?: string; errors?: { message?: string }[]; hint?: string };
    detail = body.errors?.[0]?.message ?? body.hint ?? body.error_description ?? body.message ?? body.error ?? '';
  } catch {
    // not JSON
  }
  return new HttpError(status, `${what} answered ${res.status}${detail ? `: ${detail}` : ''}`);
}

/**
 * Why the site wouldn't trade the code for a token, in words an admin can act on. The usual cause is a
 * redirect URL that isn't exactly the one registered on the site, or a wrong client secret.
 */
async function exchangeFailure(res: Response, what: string): Promise<HttpError> {
  const e = await failure(res, what, 400);
  const m = e.message.toLowerCase();
  let hint = '';
  if (/redirect/.test(m)) hint = ` The redirect URL in Settings, Admin, List sites must be exactly the one registered on ${what}.`;
  else if (/client/.test(m) || res.status === 401)
    hint = ` Check the client ID and secret in Settings, Admin, List sites, and that the redirect URL there is exactly the one registered on ${what}.`;
  else if (/expired|invalid_grant|code/.test(m)) hint = ' The code may have been used already or expired: press Link again.';
  return new HttpError(400, `${e.message}.${hint}`.replace(/\.\./g, '.'));
}

const YEAR_MS = 365 * 86_400_000;

const clamp = (n: number) => Math.max(0, Math.round(n));

// ---------------------------------------------------------------------- AniList

const AL_STATUS: Record<string, Status> = {
  CURRENT: 'reading',
  REPEATING: 'reading',
  PLANNING: 'planning',
  COMPLETED: 'completed',
  PAUSED: 'paused',
  DROPPED: 'dropped',
};
const AL_OUT: Record<Status, string> = { reading: 'CURRENT', planning: 'PLANNING', completed: 'COMPLETED', paused: 'PAUSED', dropped: 'DROPPED' };
const AL_MEDIA = 'id idMal chapters format isAdult startDate { year } synonyms title { romaji english native } coverImage { medium }';

type AlMedia = {
  id: number;
  idMal: number | null;
  chapters: number | null;
  format: string | null;
  isAdult?: boolean | null;
  startDate?: { year: number | null } | null;
  synonyms?: string[] | null;
  title: { romaji: string | null; english: string | null; native: string | null };
  coverImage?: { medium: string | null } | null;
  mediaListEntry?: AlEntry | null;
};
type AlEntry = { status: string | null; progress: number | null; score: number | null };

function alRemote(m: AlMedia, e: AlEntry | null | undefined): Remote {
  const names = [m.title.english, m.title.romaji, m.title.native, ...(m.synonyms ?? [])].filter((x): x is string => !!x);
  return {
    remote_id: m.id,
    title: m.title.english || m.title.romaji || m.title.native || `AniList ${m.id}`,
    alt_titles: [...new Set(names)],
    cover: m.coverImage?.medium ?? null,
    total_chapters: m.chapters ?? null,
    mal_id: m.idMal ?? null,
    adult: !!m.isAdult,
    status: e?.status ? (AL_STATUS[e.status] ?? null) : null,
    progress: e?.progress ?? 0,
    score: e?.score ? e.score : null,
    year: m.startDate?.year ?? null,
    format: m.format ?? null,
  };
}

export function anilist(urls: TrackerUrls): Service {
  async function gql<T>(token: string | null, query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await call(urls.anilistApi, { method: 'POST', headers, body: JSON.stringify({ query, variables }), what: 'AniList' });
    const body = (await res.json().catch(() => null)) as { data?: T; errors?: { message?: string; status?: number }[] } | null;
    if (body?.errors?.some((e) => e.status === 401 || /invalid token|unauthorized/i.test(e.message ?? '')))
      throw new Unauthorized('AniList refused the sign-in');
    if (!res.ok || !body?.data) {
      const said = body?.errors?.[0]?.message;
      if (said) throw new HttpError(502, msg('AniList: {said}', { said }));
      throw await failure(res, 'AniList');
    }
    return body.data;
  }

  return {
    key: 'anilist',
    name: 'AniList',
    pinUrl: `${urls.anilistAuth}/pin`,
    authorizeUrl(c, redirect, state) {
      // Without a secret AniList hands the token out itself (implicit grant), on the redirect it has on file.
      if (!c.clientSecret) return `${urls.anilistAuth}/authorize?${new URLSearchParams({ client_id: c.clientId, response_type: 'token' })}`;
      const q = new URLSearchParams({ client_id: c.clientId, redirect_uri: redirect, response_type: 'code', state });
      return `${urls.anilistAuth}/authorize?${q}`;
    },
    async exchange(c, code, redirect) {
      const res = await call(`${urls.anilistAuth}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ grant_type: 'authorization_code', client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: redirect, code }),
        what: 'AniList',
        keep401: true,
      });
      if (!res.ok) throw await exchangeFailure(res, 'AniList');
      const t = (await res.json()) as { access_token: string; expires_in?: number };
      // AniList tokens last a year and can't be refreshed: the reader links again then.
      return { access_token: t.access_token, refresh_token: null, expires_at: t.expires_in ? new Date(Date.now() + t.expires_in * 1000).toISOString() : null };
    },
    pasted(token) {
      return { access_token: token, refresh_token: null, expires_at: new Date(Date.now() + YEAR_MS).toISOString() };
    },
    async refresh() {
      return null;
    },
    async me(token) {
      const d = await gql<{ Viewer: { id: number; name: string } }>(token, 'query { Viewer { id name } }');
      return { id: String(d.Viewer.id), name: d.Viewer.name };
    },
    async list(token, account) {
      const out: Remote[] = [];
      // Big lists come in chunks of 500 entries.
      for (let chunk = 1; chunk < 50; chunk++) {
        const d = await gql<{ MediaListCollection: { hasNextChunk: boolean; lists: { entries: (AlEntry & { media: AlMedia })[] }[] } }>(
          token,
          `query ($userId: Int, $chunk: Int) { MediaListCollection(userId: $userId, type: MANGA, chunk: $chunk, perChunk: 500) {
             hasNextChunk lists { entries { status progress score(format: POINT_100) media { ${AL_MEDIA} } } } } }`,
          { userId: Number(account.id), chunk },
        );
        const seen = new Set(out.map((r) => r.remote_id));
        for (const l of d.MediaListCollection.lists) for (const e of l.entries) if (!seen.has(e.media.id)) out.push(alRemote(e.media, e));
        if (!d.MediaListCollection.hasNextChunk) break;
      }
      return out;
    },
    async get(token, remoteId) {
      const d = await gql<{ Media: AlMedia | null }>(
        token,
        `query ($id: Int) { Media(id: $id, type: MANGA) { ${AL_MEDIA} mediaListEntry { status progress score(format: POINT_100) } } }`,
        { id: remoteId },
      );
      return d.Media ? alRemote(d.Media, d.Media.mediaListEntry) : null;
    },
    async search(token, query) {
      const d = await gql<{ Page: { media: AlMedia[] } }>(
        token,
        `query ($q: String) { Page(perPage: 10) { media(search: $q, type: MANGA) { ${AL_MEDIA} mediaListEntry { status progress score(format: POINT_100) } } } }`,
        { q: query },
      );
      return d.Page.media.map((m) => alRemote(m, m.mediaListEntry));
    },
    async save(token, remoteId, change) {
      const vars: Record<string, unknown> = { mediaId: remoteId };
      const decl = ['$mediaId: Int'];
      const args = ['mediaId: $mediaId'];
      if (change.status) {
        vars.status = AL_OUT[change.status];
        decl.push('$status: MediaListStatus');
        args.push('status: $status');
      }
      if (change.progress !== undefined) {
        vars.progress = clamp(change.progress);
        decl.push('$progress: Int');
        args.push('progress: $progress');
      }
      if (change.score !== undefined) {
        vars.scoreRaw = change.score === null ? 0 : clamp(change.score); // scoreRaw is out of 100 whatever the reader's scale
        decl.push('$scoreRaw: Int');
        args.push('scoreRaw: $scoreRaw');
      }
      const d = await gql<{ SaveMediaListEntry: AlEntry }>(
        token,
        `mutation (${decl.join(', ')}) { SaveMediaListEntry(${args.join(', ')}) { status progress score(format: POINT_100) } }`,
        vars,
      );
      const e = d.SaveMediaListEntry;
      return { status: e.status ? (AL_STATUS[e.status] ?? null) : null, progress: e.progress ?? 0, score: e.score ? e.score : null };
    },
    async remove(token, remoteId) {
      // AniList deletes by the list entry's own id, not the series'.
      const d = await gql<{ Media: { mediaListEntry: { id: number } | null } | null }>(
        token,
        'query ($id: Int) { Media(id: $id, type: MANGA) { mediaListEntry { id } } }',
        { id: remoteId },
      );
      const entry = d.Media?.mediaListEntry?.id;
      if (!entry) return;
      await gql(token, 'mutation ($id: Int) { DeleteMediaListEntry(id: $id) { deleted } }', { id: entry });
    },
    stored(score) {
      return score;
    },
    url(id) {
      return `https://anilist.co/manga/${id}`;
    },
  };
}

// ---------------------------------------------------------------------- MyAnimeList

const MAL_STATUS: Record<string, Status> = { reading: 'reading', plan_to_read: 'planning', completed: 'completed', on_hold: 'paused', dropped: 'dropped' };
const MAL_OUT: Record<Status, string> = { reading: 'reading', planning: 'plan_to_read', completed: 'completed', paused: 'on_hold', dropped: 'dropped' };
const MAL_FIELDS = 'num_chapters,alternative_titles,media_type,start_date,nsfw,my_list_status';

type MalNode = {
  id: number;
  title: string;
  main_picture?: { medium?: string } | null;
  alternative_titles?: { synonyms?: string[]; en?: string; ja?: string } | null;
  num_chapters?: number | null;
  media_type?: string | null;
  /** "white" (safe), "gray" (maybe), "black" (18+). */
  nsfw?: string | null;
  start_date?: string | null;
  my_list_status?: MalStatus | null;
};
type MalStatus = { status?: string; score?: number; num_chapters_read?: number };

function malRemote(n: MalNode, s: MalStatus | null | undefined): Remote {
  const alt = n.alternative_titles;
  const names = [n.title, alt?.en, alt?.ja, ...(alt?.synonyms ?? [])].filter((x): x is string => !!x);
  return {
    remote_id: n.id,
    title: alt?.en || n.title,
    alt_titles: [...new Set(names)],
    cover: n.main_picture?.medium ?? null,
    total_chapters: n.num_chapters || null,
    adult: n.nsfw === 'black',
    status: s?.status ? (MAL_STATUS[s.status] ?? null) : null,
    progress: s?.num_chapters_read ?? 0,
    score: s?.score ? s.score * 10 : null,
    year: n.start_date ? Number(n.start_date.slice(0, 4)) || null : null,
    format: n.media_type ?? null,
  };
}

export function myanimelist(urls: TrackerUrls): Service {
  async function token(c: ClientConfig, form: Record<string, string>, linking = false): Promise<Tokens> {
    const body = new URLSearchParams({ client_id: c.clientId, ...(c.clientSecret ? { client_secret: c.clientSecret } : {}), ...form });
    const res = await fetch(`${urls.malAuth}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
      signal: AbortSignal.timeout(30_000),
    }).catch(() => {
      throw new HttpError(502, msg('Can\'t reach MyAnimeList'));
    });
    if (!res.ok && linking) throw await exchangeFailure(res, 'MyAnimeList');
    if (res.status === 400 || res.status === 401) throw new Unauthorized('MyAnimeList refused the sign-in');
    if (!res.ok) throw await failure(res, 'MyAnimeList');
    const t = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
    return {
      access_token: t.access_token,
      refresh_token: t.refresh_token ?? null,
      expires_at: t.expires_in ? new Date(Date.now() + t.expires_in * 1000).toISOString() : null,
    };
  }

  async function api<T>(tok: string, path: string, init: { method?: string; form?: Record<string, string> } = {}): Promise<T | null> {
    const res = await call(`${urls.malApi}${path}`, {
      method: init.method ?? 'GET',
      headers: { Authorization: `Bearer ${tok}`, Accept: 'application/json', ...(init.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body: init.form ? new URLSearchParams(init.form) : undefined,
      what: 'MyAnimeList',
    });
    if (res.status === 404) return null;
    if (!res.ok) throw await failure(res, 'MyAnimeList');
    return (await res.json()) as T;
  }

  return {
    key: 'mal',
    name: 'MyAnimeList',
    pinUrl: null,
    authorizeUrl(c, redirect, state, verifier) {
      // MyAnimeList only supports the "plain" PKCE method: the challenge is the verifier itself.
      const q = new URLSearchParams({
        response_type: 'code',
        client_id: c.clientId,
        redirect_uri: redirect,
        state,
        code_challenge: verifier,
        code_challenge_method: 'plain',
      });
      return `${urls.malAuth}/authorize?${q}`;
    },
    exchange(c, code, redirect, verifier) {
      return token(c, { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier }, true);
    },
    pasted() {
      throw new HttpError(400, msg('Paste the whole address MyAnimeList sent you to, or the code in it.'));
    },
    refresh(c, refreshToken) {
      return token(c, { grant_type: 'refresh_token', refresh_token: refreshToken });
    },
    async me(tok) {
      const u = await api<{ id: number; name: string }>(tok, '/users/@me');
      if (!u) throw new Unauthorized('MyAnimeList refused the sign-in');
      return { id: String(u.id), name: u.name };
    },
    async list(tok) {
      const out: Remote[] = [];
      let path: string | null = `/users/@me/mangalist?fields=list_status,num_chapters,alternative_titles,nsfw&limit=1000&nsfw=true`;
      for (let page = 0; path && page < 50; page++) {
        const d: { data: { node: MalNode; list_status: MalStatus }[]; paging?: { next?: string } } | null = await api(tok, path);
        if (!d) break;
        for (const item of d.data) out.push(malRemote(item.node, item.list_status));
        const next: string | undefined = d.paging?.next;
        path = next ? next.slice(next.indexOf('/users/')) : null;
      }
      return out;
    },
    async get(tok, remoteId) {
      const n = await api<MalNode>(tok, `/manga/${remoteId}?fields=${MAL_FIELDS}`);
      return n ? malRemote(n, n.my_list_status) : null;
    },
    async search(tok, query) {
      const q = query.trim();
      if (q.length < 3) return []; // MyAnimeList refuses shorter searches
      const d = await api<{ data: { node: MalNode }[] }>(tok, `/manga?q=${encodeURIComponent(q.slice(0, 64))}&limit=10&nsfw=true&fields=${MAL_FIELDS}`);
      return (d?.data ?? []).map((x) => malRemote(x.node, x.node.my_list_status));
    },
    async save(tok, remoteId, change) {
      const form: Record<string, string> = {};
      if (change.status) form.status = MAL_OUT[change.status];
      if (change.progress !== undefined) form.num_chapters_read = String(clamp(change.progress));
      if (change.score !== undefined) form.score = String(change.score === null ? 0 : Math.min(10, Math.max(1, Math.round(change.score / 10))));
      const s = await api<MalStatus>(tok, `/manga/${remoteId}/my_list_status`, { method: 'PATCH', form });
      return {
        status: s?.status ? (MAL_STATUS[s.status] ?? null) : null,
        progress: s?.num_chapters_read ?? 0,
        score: s?.score ? s.score * 10 : null,
      };
    },
    async remove(tok, remoteId) {
      const res = await call(`${urls.malApi}/manga/${remoteId}/my_list_status`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tok}`, Accept: 'application/json' },
        what: 'MyAnimeList',
      });
      // 404: it wasn't on the list
      if (!res.ok && res.status !== 404) throw await failure(res, 'MyAnimeList');
      await res.body?.cancel();
    },
    stored(score) {
      return score === null ? null : Math.min(10, Math.max(1, Math.round(score / 10))) * 10;
    },
    url(id) {
      return `https://myanimelist.net/manga/${id}`;
    },
  };
}

export function services(urls: TrackerUrls = DEFAULT_URLS): Record<ServiceKey, Service> {
  return { anilist: anilist(urls), mal: myanimelist(urls) };
}
