/**
 * Client for ManhuaReader's own server (`/api/*`, ManhuaReader 0.5.0 and later; see docs/server.md).
 * That server keeps the accounts, reading progress and libraries, and reads series, chapters and
 * pages from ManhuaScraper with its API key. The apps never talk to ManhuaScraper themselves.
 *
 * The token goes in the `Authorization` header for JSON calls. Image URLs carry a picture token in
 * `?token=` instead (1.5.0: signed, read-only, two days), because `<img>` tags (web) cannot send
 * headers; servers before 1.5.0 take the sign-in token there.
 */
import { type PictureSize, sizedPath } from '@/shared/lib/pictures';
import { language, t } from '@/shared/i18n/i18n';
import { sleep, timeoutSignal } from '@/shared/lib/async';
import { invalidate, mutating } from './cache';
import type {
  AdultCheck,
  DeviceSession,
  LoginResult,
  Me,
  MeUpdate,
  MeUpdated,
  MediaToken,
  ReadingStats,
  Role,
  SecurityEvent,
  ServerInfo,
  TwoFactorStart,
  User,
  UserRow,
} from '@/domains/account/model/types';
import type { BookCard, BookDetail, BookKind, BookPosition, BookProgress, BookText, DiscoveredBook, UpcomingBook } from '@/domains/books/model/types';
import type { ArrivedDay, ReleaseCalendar, ReleasePage, Update } from '@/domains/calendar/model/types';
import type { DiscoverEvent, ForYouAnswer, HomeAnswer } from '@/domains/home/model/types';
import type { SlimLibrary } from '@/domains/library/model/slim';
import type { Merged } from '@/domains/reader/model/merged';
import type { DoublesAnswer, FilterNames, FolderListing, LibraryKind, LibraryStatus, Scope, SearchResult } from '@/domains/library/model/types';
import type {
  ListContent,
  ListEntry,
  ListLink,
  ListLinkStart,
  ListMedia,
  ListRef,
  ListService,
  ListStatus,
  ListSyncSummary,
  SeriesLists,
} from '@/domains/lists/model/types';
import type { PeopleRole, PersonBrief, PersonPage } from '@/domains/people/model/types';
import type { ChapterDetail, Progress } from '@/domains/reader/model/types';
import type { DiscoverAnswer, Discovered, ScraperSeries, SeriesRequest } from '@/domains/requests/model/types';
import type { MetaIds, SeriesCard, SeriesDetail, SeriesMatch, Unmatched } from '@/domains/series/model/types';
import type { ServerSettings, SettingsUpdate } from '@/domains/settings/model/types';
import type { Taste } from '@/domains/taste/model/types';

/** The reader's own day: "2026-12-11". */
function localDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    /** The rest of the server's answer (`two_factor_required`, `setup_code_required`, `admin_needs`). */
    public body: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Turns what people type ("nas:8788", "http://10.0.0.5:8788/", "https://manga.example.com/api")
 * into a base URL without a trailing slash.
 */
export function normalizeServer(input: string): string {
  let s = input.trim();
  if (!s) throw new Error(t('Enter the address of your ManhuaReader server'));
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    throw new Error(t('“{input}” is not a web address', { input: input.trim() }));
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(t('The address must start with http:// or https://'));
  }
  let path = url.pathname.replace(/\/+$/, '');
  path = path.replace(/\/api(\/.*)?$/, '');
  return `${url.protocol}//${url.host}${path}`;
}

/** -1, 0 or 1, like a comparator, for dotted versions ("2.10.0" > "2.9.1"). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** How long a request may take before it ends with a clear error (the body included). */
export const REQUEST_TIMEOUT_MS = 15_000;
/** The wait before a failed load is tried once more. */
export const RETRY_DELAY_MS = 400;

/** For work the server does while the app waits (a library scan, a list sync, searching every metadata site). */
export const LONG_REQUEST_MS = 120_000;

export type ClientOptions = { timeoutMs?: number; retryDelayMs?: number };

type RequestInit_ = { method?: string; body?: unknown; signal?: AbortSignal; timeoutMs?: number; keepalive?: boolean };

/** Answers worth one more try: the server or a proxy in front of it was busy or restarting. */
const RETRY_STATUS = new Set([502, 503, 504]);

function timedOut(): ApiError {
  return new ApiError(t('The server took too long to answer. Check your connection and try again.'), 0, { timeout: true });
}

async function errorOf(res: Response): Promise<ApiError> {
  let body: Record<string, unknown> = {};
  try {
    const parsed = await res.json();
    if (parsed && typeof parsed === 'object') body = parsed;
    const detail = parsed?.detail;
    if (typeof detail === 'string') return new ApiError(detail, res.status, body);
    if (detail?.message) return new ApiError(String(detail.message), res.status, body);
  } catch {
    // not JSON
  }
  if (res.status === 401) return new ApiError(t('Signed out. Sign in again.'), res.status, body);
  if (res.status === 404) return new ApiError(t('Not found'), res.status, body);
  return new ApiError(t('The server answered {status}', { status: res.status }), res.status, body);
}

export class Client {
  constructor(
    public readonly server: string,
    public readonly token: string | null,
    private readonly fetchImpl: FetchLike = (input, init) => fetch(input, init),
    /**
     * The picture token for image URLs, read at each call (it is renewed without a new Client): a
     * string; null while the app fetches one (images wait); or undefined for servers before 1.5.0,
     * which take the sign-in token there.
     */
    private readonly media?: () => string | null | undefined,
    /** Time limit and retry wait (tests make them short). */
    private readonly options: ClientOptions = {},
  ) {}

  withToken(token: string | null): Client {
    return new Client(this.server, token, this.fetchImpl, this.media, this.options);
  }

  /** Absolute URL of an API path ("/api/...") or of a URL the API returned. */
  url(path: string): string {
    if (/^[a-z]+:\/\//i.test(path)) return path;
    return `${this.server}${path.startsWith('/') ? '' : '/'}${path}`;
  }

  /** URL for an image or file: absolute, with the picture token (older servers: the sign-in token) as a query parameter. */
  imageUrl(path: string): string {
    const url = this.url(path);
    const media = this.media ? this.media() : undefined;
    const token = media === undefined ? this.token : media;
    if (!token) return url;
    return `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
  }

  /**
   * A picture as expo-image takes it: its URL (with the picture token) and the key it is kept under on the
   * device, which stays the same when the token changes. `size`: a smaller copy (pictures.ts, 1.13.0).
   */
  picture(path: string, size: PictureSize | null = null): { uri: string; cacheKey: string } {
    const sized = sizedPath(path, size);
    return { uri: this.imageUrl(sized), cacheKey: this.url(sized) };
  }

  headers(json = false): Record<string, string> {
    // the server answers in the app's language (its messages, Discover's reasons, chapter names) (1.24.0)
    const h: Record<string, string> = { Accept: 'application/json', 'Accept-Language': language() };
    if (json) h['Content-Type'] = 'application/json';
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }

  /** `timeoutMs`: this request's own time limit (LONG_REQUEST_MS for slow work on the server). */
  request<T>(path: string, init: RequestInit_ = {}): Promise<T> {
    const method = (init.method ?? 'GET').toUpperCase();
    const sent = this.send<T>(path, init);
    // a change on its way: screens coming back wait for it before they decide what to load (cache.ts)
    if (method !== 'GET' && method !== 'HEAD' && !path.startsWith('/api/for-you/events')) mutating(this, sent);
    return sent;
  }

  /**
   * One request with a time limit (REQUEST_TIMEOUT_MS, joined with the caller's signal). A load (GET,
   * HEAD) is tried once more after a network error or a 502/503/504; a change never is, nor anything
   * the caller aborted.
   */
  private async send<T>(path: string, init: RequestInit_): Promise<T> {
    const method = (init.method ?? 'GET').toUpperCase();
    const idempotent = method === 'GET' || method === 'HEAD';
    const timeoutMs = init.timeoutMs ?? this.options.timeoutMs ?? REQUEST_TIMEOUT_MS;
    for (let attempt = 0; ; attempt++) {
      const again = idempotent && attempt === 0;
      const clock = timeoutSignal(timeoutMs, init.signal);
      try {
        let res: Response;
        try {
          res = await this.fetchImpl(this.url(path), {
            method: init.method ?? 'GET',
            headers: this.headers(init.body !== undefined),
            body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
            // web: the request outlives a page that is closing
            ...(init.keepalive ? { keepalive: true } : {}),
            signal: clock.signal,
          });
        } catch (e) {
          if (init.signal?.aborted) throw e;
          if (clock.timedOut()) throw timedOut();
          if (again) {
            await this.backoff(init.signal);
            continue;
          }
          throw new ApiError(t("Can't reach {server}. Check the address and your connection.", { server: this.server }), 0);
        }
        if (!res.ok) {
          if (again && RETRY_STATUS.has(res.status)) {
            await this.backoff(init.signal);
            continue;
          }
          throw await errorOf(res);
        }
        // Any mutation (except passive analytics) marks cached GET responses stale so the next screen focus refetches
        if (!idempotent && !path.startsWith('/api/for-you/events')) invalidate(this);
        if (res.status === 204) return undefined as T;
        try {
          return (await res.json()) as T;
        } catch (e) {
          if (init.signal?.aborted) throw e;
          if (clock.timedOut()) throw timedOut();
          // a captive portal (hotel or café Wi-Fi) answers with its own web page
          throw new ApiError(
            t('The server sent a web page, not an answer from ManhuaReader. If this Wi-Fi wants you to sign in first, open a browser and do that.'),
            res.status,
          );
        }
      } finally {
        clock.clear();
      }
    }
  }

  private backoff(signal?: AbortSignal): Promise<void> {
    return sleep(this.options.retryDelayMs ?? RETRY_DELAY_MS, signal);
  }

  /** Checks that the address is a ManhuaReader server. */
  async serverInfo(): Promise<ServerInfo> {
    let info: ServerInfo;
    try {
      info = await this.request<ServerInfo>('/api/server');
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 401)) {
        throw new ApiError(t('That address is not a ManhuaReader server. Use the ManhuaReader address (port 8788), not ManhuaScraper’s.'), e.status);
      }
      throw e;
    }
    if (info?.app !== 'ManhuaReader') {
      throw new ApiError(t('That address is not a ManhuaReader server. Use the ManhuaReader address (port 8788), not ManhuaScraper’s.'), 0);
    }
    return info;
  }

  /** Signs in; `code` is the two-step sign-in code (or a recovery code) when the server asks for one. */
  login(username: string, password: string, device?: string, code?: string): Promise<LoginResult> {
    return this.request('/api/login', { method: 'POST', body: { username, password, device, ...(code ? { code } : {}) } });
  }

  /** Creates the first account (an admin), only while there is none. `setupCode`: from the server's log, outside the home network. */
  async setup(username: string, password: string, device?: string, setupCode?: string): Promise<LoginResult> {
    const res = await this.request<{ token: string; expires_at: string; user: User; version: string; media_token?: string; media_expires_at?: string }>(
      '/api/setup',
      { method: 'POST', body: { username, password, device, ...(setupCode ? { setup_code: setupCode } : {}) } },
    );
    return {
      token: res.token,
      username: res.user.username,
      user_id: res.user.id,
      role: res.user.role,
      expires_at: res.expires_at,
      version: res.version,
      media_token: res.media_token,
      media_expires_at: res.media_expires_at,
    };
  }

  /** A fresh picture token (1.5.0; older servers answer 404). */
  newMediaToken(): Promise<MediaToken> {
    return this.request('/api/media-token');
  }

  /** This account's signed-in devices (1.5.0). */
  sessions(): Promise<DeviceSession[]> {
    return this.request('/api/me/sessions');
  }

  endSession(id: string): Promise<{ ok: boolean }> {
    return this.request(`/api/me/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  endOtherSessions(): Promise<{ ok: boolean }> {
    return this.request('/api/me/sessions/logout-others', { method: 'POST' });
  }

  /** Two-step sign-in, step 1: a secret for the authenticator app. */
  startTwoFactor(currentPassword: string): Promise<TwoFactorStart> {
    return this.request('/api/me/two-factor', { method: 'POST', body: { current_password: currentPassword } });
  }

  /** Step 2: the first code turns it on; the answer has the recovery codes (shown once). */
  confirmTwoFactor(code: string): Promise<Me & { recovery_codes: string[] }> {
    return this.request('/api/me/two-factor/confirm', { method: 'POST', body: { code } });
  }

  disableTwoFactor(currentPassword: string, code: string): Promise<Me> {
    return this.request('/api/me/two-factor/disable', { method: 'POST', body: { current_password: currentPassword, code } });
  }

  newRecoveryCodes(currentPassword: string): Promise<{ recovery_codes: string[] }> {
    return this.request('/api/me/two-factor/recovery-codes', { method: 'POST', body: { current_password: currentPassword } });
  }

  /** Admins: sign-ins, wrong passwords and admin changes, newest first. */
  securityLog(before?: number | null, limit = 100): Promise<SecurityEvent[]> {
    return this.request(`/api/admin/security-log?limit=${limit}${before ? `&before=${before}` : ''}`);
  }

  /** Admins: series that might be 18+ but aren't marked. */
  /** Admins: series that look like one title in two folders, and those merged before (1.50.0). */
  doubles(): Promise<DoublesAnswer> {
    return this.request('/api/admin/doubles', { timeoutMs: LONG_REQUEST_MS });
  }

  /** Admins: `from` shows as part of `into` from now on; no file changes. */
  mergeSeries(from: number, into: number): Promise<DoublesAnswer> {
    return this.request('/api/admin/doubles/merge', { method: 'POST', body: { from, into }, timeoutMs: LONG_REQUEST_MS });
  }

  /** Admins: these are not the same title; not suggested again. */
  keepApart(ids: number[]): Promise<DoublesAnswer> {
    return this.request('/api/admin/doubles/apart', { method: 'POST', body: { ids } });
  }

  unmergeSeries(id: number): Promise<DoublesAnswer> {
    return this.request(`/api/admin/doubles/${id}`, { method: 'DELETE', timeoutMs: LONG_REQUEST_MS });
  }

  /** Where chapters saved from a merged folder belong now (1.50.0; an older server: 404). */
  merged(): Promise<Merged> {
    return this.request('/api/merged');
  }

  adultCheck(): Promise<AdultCheck> {
    return this.request('/api/admin/adult-check');
  }

  /** Admins: 18+ (true), not 18+ (false) or automatic (null) for many series. */
  setAdultMany(seriesIds: number[], adult: boolean | null): Promise<{ changed: number }> {
    return this.request('/api/admin/adult', { method: 'POST', body: { series_ids: seriesIds, adult } });
  }

  logout(): Promise<{ ok: boolean }> {
    return this.request('/api/logout', { method: 'POST' });
  }

  me(): Promise<Me> {
    return this.request('/api/me');
  }

  /** This reader's totals, for the cultivation realm (1.31.0; older servers answer 404). */
  readingStats(): Promise<ReadingStats> {
    return this.request('/api/me/stats');
  }

  /** The user's own settings: 18+ choice, password. */
  updateMe(body: MeUpdate): Promise<MeUpdated> {
    return this.request('/api/me', { method: 'PUT', body });
  }

  /** The server library (series with downloaded chapters), or with `scope: 'mine'` the user's own. */
  library(scope: Scope = 'server', all = false): Promise<SeriesCard[]> {
    return this.request(`/api/library?scope=${scope}${all ? '&all=true' : ''}`);
  }

  /** The whole list in its small form, or what changed since `since` (1.46.0; an older server sends the list itself). Use loadLibrary(). */
  librarySlim(since: string | null): Promise<SlimLibrary | SeriesCard[]> {
    return this.request(`/api/library?scope=server&slim=1${since ? `&since=${encodeURIComponent(since)}` : ''}`);
  }

  /** Home in one answer (1.46.0; older servers answer 404). Use loadHome(). */
  home(): Promise<HomeAnswer> {
    return this.request(`/api/home?today=${localDay()}&tz=${-new Date().getTimezoneOffset()}`);
  }

  /** Everyone credited on a series the user may see, by name: the choices of the Library's Staff and Studios filters (1.14.0). */
  libraryPeople(): Promise<FilterNames> {
    return this.request('/api/library/people');
  }

  /** Adds a series to the user's own library, or takes it out. */
  setInLibrary(
    seriesId: number,
    inLibrary: boolean,
  ): Promise<{ series_id: number; in_library: boolean; added_at: string | null; my_status?: ListStatus | null }> {
    return this.request(`/api/shelf/${seriesId}`, { method: inLibrary ? 'PUT' : 'DELETE' });
  }

  /** Sets the reader's own status for a series (1.7.0); puts it in My library when it isn't. */
  setMyStatus(seriesId: number, status: ListStatus): Promise<{ series_id: number; in_library: boolean; my_status: ListStatus }> {
    return this.request(`/api/shelf/${seriesId}/status`, { method: 'PUT', body: { status } });
  }

  /**
   * Discover picked for this reader (1.23.0): series, ebooks and audiobooks with why, and the mood their last
   * reads show. Servers before 1.23.0 answer 404: Home then falls back on its own picks.
   */
  forYou(limit = 20): Promise<ForYouAnswer> {
    return this.request(`/api/for-you?limit=${limit}&today=${localDay()}`);
  }

  /** What those picks go by for this reader, and which series and books say so (1.44.0; older servers answer 404). */
  taste(): Promise<Taste> {
    return this.request(`/api/taste?today=${localDay()}`);
  }

  /** What the apps saw (DiscoverEvent), for the picks to learn from. */
  discoverEvents(events: DiscoverEvent[]): Promise<{ recorded: number }> {
    return this.request('/api/for-you/events', { method: 'POST', body: { events } });
  }

  continueReading(limit = 20): Promise<SeriesCard[]> {
    return this.request(`/api/continue?limit=${limit}`);
  }

  /** New chapters, newest first. `perSeries`: only the newest chapter of each series (1.1.0; older servers send every chapter). */
  updates(limit = 50, scope: Scope = 'server', perSeries = false): Promise<Update[]> {
    return this.request(`/api/updates?limit=${limit}&scope=${scope}${perSeries ? '&per_series=true' : ''}`);
  }

  /** What arrived, `days` days with chapters at a time, before `before` (a YYYY-MM-DD in the reader's time zone). */
  releases(before?: string, days = 14, scope: Scope = 'server'): Promise<ReleasePage> {
    const tz = -new Date().getTimezoneOffset();
    return this.request(`/api/releases?days=${days}&tz=${tz}${scope === 'mine' ? '&scope=mine' : ''}${before ? `&before=${before}` : ''}`);
  }

  series(id: number): Promise<SeriesDetail> {
    return this.request(`/api/series/${id}`);
  }

  /** Other titles, people, tags (1.8.0); the app matches titles itself. */
  search(q: string, signal?: AbortSignal): Promise<SearchResult> {
    return this.request(`/api/search?q=${encodeURIComponent(q)}`, { signal });
  }

  people(opts: { q?: string; role?: PeopleRole | null; sort?: 'name' | 'works'; limit?: number } = {}): Promise<{ total: number; people: PersonBrief[] }> {
    const p = new URLSearchParams();
    if (opts.q) p.set('q', opts.q);
    if (opts.role) p.set('role', opts.role);
    if (opts.sort) p.set('sort', opts.sort);
    if (opts.limit) p.set('limit', String(opts.limit));
    return this.request(`/api/people?${p.toString()}`);
  }

  /**
   * A person's page. Their details (about, picture, works elsewhere) are looked up by the server ahead of
   * time; when they are not there yet the page says "pending". `wait` (seconds): 0 answers at once with
   * what there is, more holds the answer until the details arrive (1.13.0 servers; older ones wait a few
   * seconds whatever is asked).
   */
  /**
   * A person's page. The server answers with what it has; with `wait` (seconds) it holds the request while
   * it looks up details it hasn't got. `ahead`: nobody is looking at the page yet (it is fetched for
   * later), so the look-up stands behind the ones somebody waits for.
   */
  person(id: number, wait = 0, ahead = false): Promise<PersonPage> {
    return this.request(`/api/people/${id}?wait=${wait}${ahead ? '&ahead=1' : ''}`);
  }

  chapter(id: number): Promise<ChapterDetail> {
    return this.request(`/api/chapters/${id}`);
  }

  /** Only the place in a chapter, which answers faster than the chapter (1.43.2; a 404 on older servers). */
  progress(chapterId: number): Promise<{ progress: Progress | null }> {
    return this.request(`/api/progress/${chapterId}`);
  }

  /** With `offset`, the server finishes a chapter only when `completed` says so (a long last page is not read at its top). */
  saveProgress(
    chapterId: number,
    page: number,
    pages?: number | null,
    completed?: boolean,
    offset?: number | null,
    opts: { timeoutMs?: number; keepalive?: boolean } = {},
  ): Promise<Progress> {
    return this.request(`/api/progress/${chapterId}`, {
      ...opts,
      method: 'PUT',
      body: { page, pages: pages ?? null, completed: completed ?? null, ...(offset === undefined || offset === null ? {} : { offset }) },
    });
  }

  mark(body: { chapter_ids?: number[]; series_id?: number; up_to?: number; read: boolean }): Promise<{ changed: number }> {
    return this.request('/api/progress', { method: 'POST', body });
  }

  // ---------------------------------------------------------------- admins

  users(): Promise<UserRow[]> {
    return this.request('/api/users');
  }

  addUser(body: { username: string; password: string; role: Role; allow_adult: boolean; can_download?: boolean }): Promise<UserRow> {
    return this.request('/api/users', { method: 'POST', body });
  }

  updateUser(id: number, body: { username?: string; password?: string; role?: Role; allow_adult?: boolean; can_download?: boolean | null; reset_two_factor?: boolean }): Promise<UserRow> {
    return this.request(`/api/users/${id}`, { method: 'PUT', body });
  }

  signOutUser(id: number): Promise<{ ok: boolean }> {
    return this.request(`/api/users/${id}/logout`, { method: 'POST' });
  }

  removeUser(id: number): Promise<{ ok: boolean }> {
    return this.request(`/api/users/${id}`, { method: 'DELETE' });
  }

  settings(): Promise<ServerSettings> {
    return this.request('/api/settings');
  }

  updateSettings(body: SettingsUpdate): Promise<ServerSettings> {
    return this.request('/api/settings', { method: 'PUT', body });
  }

  /** Checks the connection to ManhuaScraper. */
  testScraper(): Promise<{ ok: boolean; app: string; version: string }> {
    return this.request('/api/settings/test', { method: 'POST' });
  }

  // ---------------------------------------------------------------- the library folders and metadata (admins, 1.0.0)

  libraryStatus(): Promise<LibraryStatus> {
    return this.request('/api/admin/library');
  }

  addLibrary(path: string, kind: LibraryKind = 'comics'): Promise<LibraryStatus> {
    return this.request('/api/admin/libraries', { method: 'POST', body: { path, kind } });
  }

  testChaptarr(): Promise<{ ok: boolean; app: string; version: string }> {
    return this.request('/api/settings/chaptarr/test', { method: 'POST' });
  }

  /** The folders an admin can make libraries: the places to start from, or the folders inside `path` (1.22.0). */
  folders(path?: string | null): Promise<FolderListing> {
    return this.request(`/api/admin/folders${path ? `?path=${encodeURIComponent(path)}` : ''}`);
  }

  removeLibrary(id: number): Promise<LibraryStatus> {
    return this.request(`/api/admin/libraries/${id}`, { method: 'DELETE' });
  }

  /** Reads every library folder again (`wait`: answer when done). */
  scanLibrary(wait = false): Promise<LibraryStatus> {
    return this.request('/api/admin/library/scan', { method: 'POST', body: { wait }, timeoutMs: wait ? LONG_REQUEST_MS : undefined });
  }

  unmatched(): Promise<Unmatched[]> {
    return this.request('/api/admin/matches');
  }

  seriesMatch(seriesId: number, q?: string): Promise<SeriesMatch> {
    return this.request(`/api/series/${seriesId}/match${q ? `?q=${encodeURIComponent(q)}` : ''}`, { timeoutMs: LONG_REQUEST_MS });
  }

  /** Use these entries for the series' metadata, or none (`none`), or find them again (`auto`). */
  setSeriesMatch(seriesId: number, body: Partial<MetaIds> | { none: true } | { auto: true }): Promise<{ ok: boolean; metadata: string }> {
    return this.request(`/api/series/${seriesId}/match`, { method: 'PUT', body, timeoutMs: LONG_REQUEST_MS });
  }

  /** Says by hand whether a chapter is a side story, set after the main story (1.47.0); null: as its title and number say. */
  setChapterSide(chapterId: number, side: boolean | null): Promise<{ id: number; label: string | null; aside: boolean }> {
    return this.request(`/api/chapters/${chapterId}/side`, { method: 'PUT', body: { side } });
  }

  /** Marks a series 18+ or not by hand; null: as the files and sites say. */
  setSeriesAdult(seriesId: number, adult: boolean | null): Promise<{ series_id: number; adult: boolean; override: boolean | null }> {
    return this.request(`/api/series/${seriesId}/adult`, { method: 'PUT', body: { adult } });
  }

  // ---------------------------------------------------------------- ManhuaScraper, optional (1.0.0)

  seriesScraper(seriesId: number): Promise<{ connected: boolean; series: ScraperSeries | null; error?: string }> {
    return this.request(`/api/series/${seriesId}/scraper`);
  }

  /** Searches every metadata site ManhuaScraper uses (1.18.0); a server before that answers with MangaUpdates alone. */
  async discover(q: string): Promise<DiscoverAnswer> {
    const found = await this.request<DiscoverAnswer | Discovered[]>(`/api/discover?q=${encodeURIComponent(q)}&sources=all`, { timeoutMs: LONG_REQUEST_MS });
    return Array.isArray(found) ? { results: found, sources: [], own: false } : found;
  }

  /**
   * `connected`: ManhuaScraper is there (series); `books`: Chaptarr is (1.10.0); `sources`: the metadata
   * sites a series search looks on (1.18.0; empty while ManhuaScraper doesn't say).
   */
  requests(): Promise<{ connected: boolean; books?: boolean; sources?: { key: string; name: string }[]; direct?: boolean; requests: SeriesRequest[] }> {
    return this.request('/api/requests');
  }

  discoverBooks(q: string, kind: BookKind): Promise<DiscoveredBook[]> {
    return this.request(`/api/discover/books?q=${encodeURIComponent(q)}&kind=${kind}`, { timeoutMs: LONG_REQUEST_MS });
  }

  requestSeries(body: {
    /** The site a series was found on (mangaupdates when left out), or chaptarr-ebook / chaptarr-audiobook for books (1.10.0). */
    indexer?: string;
    author?: string | null;
    foreign_author_id?: string | null;
    indexer_id: string;
    title: string;
    cover?: string | null;
    year?: string | null;
    type?: string | null;
    adult?: boolean;
    note?: string;
  }): Promise<SeriesRequest> {
    return this.request('/api/requests', { method: 'POST', body: { indexer: 'mangaupdates', ...body } });
  }

  decideRequest(id: number, status: 'approved' | 'denied', note?: string): Promise<SeriesRequest> {
    return this.request(`/api/requests/${id}`, { method: 'PUT', body: { status, ...(note !== undefined ? { note } : {}) } });
  }

  cancelRequest(id: number): Promise<{ ok: boolean }> {
    return this.request(`/api/requests/${id}`, { method: 'DELETE' });
  }

  /** ManhuaScraper's release calendar, linked to the series here; `scope` mine: only my library (1.1.0). */
  /** `until`: only what is due up to that day (1.46.0; older servers send all of it, and `more` is missing). */
  calendar(start?: string, end?: string, scope: Scope = 'server', fresh = false, until?: string): Promise<ReleaseCalendar> {
    const q = ['slim=1', until ? `until=${until}` : '', start ? `start=${start}` : '', end ? `end=${end}` : '', scope === 'mine' ? 'scope=mine' : '', fresh ? 'fresh=1' : ''].filter(Boolean).join('&');
    return this.request(`/api/calendar${q ? `?${q}` : ''}`);
  }

  // ---------------------------------------------------------------- the reader's own lists (0.9.0)

  /** Every linked account, and a row for each site not linked yet (a server before 1.19.0: one row per site). */
  lists(): Promise<ListLink[]> {
    return this.request('/api/lists?accounts=1');
  }

  /**
   * The site's sign-in page to send the reader to. `web`: come back to /settings in this browser.
   * `content`: what a new account syncs (an account linked already keeps its choices).
   */
  linkList(service: ListService, web: boolean, content?: ListContent): Promise<ListLinkStart> {
    return this.request(`/api/lists/${service}/link`, { method: 'POST', body: { web, content } });
  }

  /** Finishes a link with what the reader copied: the address the site sent them to, its code, or AniList's token. `again`: that account was linked already. */
  finishList(service: ListService, input: string, content?: ListContent): Promise<ListLink & { again?: boolean }> {
    return this.request(`/api/lists/${service}/finish`, { method: 'POST', body: { input, content } });
  }

  unlinkList(ref: ListRef): Promise<ListLink> {
    return this.request(`/api/lists/${ref}`, { method: 'DELETE' });
  }

  updateList(
    ref: ListRef,
    body: {
      import_statuses?: ListStatus[];
      sync_progress?: boolean;
      sync_ratings?: boolean;
      add_to_list?: boolean;
      sync_adult?: boolean;
      content?: ListContent;
    },
  ): Promise<ListLink> {
    return this.request(`/api/lists/${ref}`, { method: 'PUT', body });
  }

  syncList(ref: ListRef): Promise<ListLink & { summary: ListSyncSummary }> {
    return this.request(`/api/lists/${ref}/sync`, { method: 'POST', timeoutMs: LONG_REQUEST_MS });
  }

  listEntries(ref: ListRef, only?: 'matched' | 'unmatched'): Promise<ListEntry[]> {
    return this.request(`/api/lists/${ref}/entries${only ? `?only=${only}` : ''}`);
  }

  searchList(ref: ListRef, q: string): Promise<ListMedia[]> {
    return this.request(`/api/lists/${ref}/search?q=${encodeURIComponent(q)}`);
  }

  /** What each linked account says about a series. */
  seriesLists(seriesId: number): Promise<SeriesLists> {
    return this.request(`/api/series/${seriesId}/lists?accounts=1`);
  }

  /** Picks the entry on a list for a series; null: it isn't on that site. */
  matchSeries(seriesId: number, ref: ListRef, remoteId: number | null): Promise<SeriesLists> {
    return this.request(`/api/series/${seriesId}/lists/${ref}?accounts=1`, { method: 'PUT', body: { remote_id: remoteId } });
  }

  /** The reader's rating, 1 to 100 (null clears it). */
  rate(seriesId: number, score: number | null): Promise<{ series_id: number; rating: number | null }> {
    return this.request(`/api/series/${seriesId}/rating`, { method: 'PUT', body: { score } });
  }

  // ---------------------------------------------------------------- books and audiobooks (1.6.0)

  books(kind?: BookKind, scope: Scope = 'server'): Promise<BookCard[]> {
    const q = new URLSearchParams({ scope });
    if (kind) q.set('kind', kind);
    return this.request(`/api/books?${q}`);
  }

  book(id: number): Promise<BookDetail> {
    return this.request(`/api/books/${id}`);
  }

  /** An audiobook's text to read along. A server from before 1.16.0 has none. */
  bookText(id: number): Promise<BookText> {
    return this.request<BookText>(`/api/books/${id}/text`).catch((e) => {
      if (e instanceof ApiError && e.status === 404) return { ebook: null, sections: [] };
      throw e;
    });
  }

  /** Books in progress, the last touched first. */
  continueBooks(kind?: BookKind, limit = 20): Promise<BookCard[]> {
    return this.request(`/api/books/continue?limit=${limit}${kind ? `&kind=${kind}` : ''}`);
  }

  /** Books added last. */
  recentBooks(kind?: BookKind, limit = 20): Promise<BookCard[]> {
    return this.request(`/api/books/recent?limit=${limit}${kind ? `&kind=${kind}` : ''}`);
  }

  /** Books that arrived, by day in the app's time zone, before `before` and from `after` (YYYY-MM-DD). */
  arrivedBooks(after: string, before?: string): Promise<ArrivedDay[]> {
    const tz = -new Date().getTimezoneOffset();
    return this.request(`/api/books/arrived?tz=${tz}&after=${after}${before ? `&before=${before}` : ''}`);
  }

  upcomingBooks(start?: string, end?: string, fresh = false): Promise<{ connected: boolean; items: UpcomingBook[]; error?: string }> {
    const q = new URLSearchParams();
    if (start) q.set('start', start);
    if (end) q.set('end', end);
    if (fresh) q.set('fresh', '1');
    return this.request(`/api/books/upcoming${q.size ? `?${q}` : ''}`);
  }

  saveBookProgress(id: number, body: { position?: BookPosition | null; fraction: number; completed?: boolean }, keepalive = false): Promise<BookProgress> {
    if (keepalive) {
      // the page is closing: fetch must outlive it
      invalidate(this);
      return this.fetchImpl(this.url(`/api/books/${id}/progress`), {
        method: 'PUT',
        headers: this.headers(true),
        body: JSON.stringify(body),
        keepalive: true,
      } as RequestInit).then((r) => r.json() as Promise<BookProgress>);
    }
    return this.request(`/api/books/${id}/progress`, { method: 'PUT', body });
  }

  resetBookProgress(id: number): Promise<{ book_id: number; progress: null }> {
    return this.request(`/api/books/${id}/progress`, { method: 'DELETE' });
  }

  setBookInLibrary(id: number, inLibrary: boolean): Promise<{ book_id: number; in_library: boolean }> {
    return this.request(`/api/books/${id}/shelf`, { method: inLibrary ? 'PUT' : 'DELETE' });
  }

  /** A file of a book, with the token in the address (players and readers can't send headers). */
  bookFileUrl(id: number, index: number, download = false, lite = false): string {
    const q = [download ? 'download=1' : '', lite ? 'lite=1' : ''].filter(Boolean).join('&');
    return this.imageUrl(`/api/books/${id}/files/${index}${q ? `?${q}` : ''}`);
  }
}
