/**
 * Client for ManhuaReader's own server (`/api/*`, ManhuaReader 0.5.0 and later; see docs/server.md).
 * That server keeps the accounts, reading progress and libraries, and reads series, chapters and
 * pages from ManhuaScraper with its API key. The apps never talk to ManhuaScraper themselves.
 *
 * The token goes in the `Authorization` header for JSON calls. Image URLs carry a picture token in
 * `?token=` instead (1.5.0: signed, read-only, two days), because `<img>` tags (web) cannot send
 * headers; servers before 1.5.0 take the sign-in token there.
 */
import { type PictureSize, sizedPath } from './pictures';
import { language, t } from './i18n';

export type Progress = {
  page: number;
  /** How far into the page, 0 (its top) to 1 (its bottom), at the reading line. Null when saved by an app before 0.8.0. */
  offset?: number | null;
  pages: number | null;
  completed: boolean;
  updated_at: string | null;
};

export type ChapterBrief = {
  id: number;
  number: number;
  /** The chapter's real name ("The Weakest Hunter"), never just "Chapter 12". Null when no site names it. */
  title: string | null;
  /** Volume number from MangaDex ("3"). ManhuaScraper 2.2.0 and later. */
  volume?: string | null;
  label: string;
  progress: Progress | null;
};

/** A tag: AniList's (ranked, spoilers marked) or, without AniList, one of MangaUpdates' (rank null). */
export type Tag = {
  name: string;
  /** 0 to 100: how strongly it applies. Null for MangaUpdates tags. */
  rank: number | null;
  category: string | null;
  /** Hide until the reader asks to see spoilers. */
  spoiler: boolean;
  description: string | null;
};

/** A character or a staff member. `image` is an API path (load it with `client.imageUrl`), or null. */
export type Person = {
  name: string;
  native: string | null;
  /** Characters: "Main", "Supporting", "Background". Staff: "Story", "Art (chs 1-179)", "Original Story" ... */
  role: string | null;
  image: string | null;
  url: string | null;
};

export type Relation = {
  relation: string | null; // "Sequel", "Prequel", "Adaptation", "Side story" ...
  title: string | null;
  type: string | null; // "Manga", "Anime", "Novel"
  format: string | null; // "MANGA", "TV", "NOVEL" ...
  image: string | null;
  url: string | null;
  /** Set when the related series is in the library: open it in the app. */
  series_id: number | null;
};

export type ExternalLink = {
  site: string;
  url: string;
  /** "info" (AniList, MyAnimeList, MangaDex, MangaUpdates), "streaming" (official sites), "social" ... */
  type: string | null;
};

export type SeriesCard = {
  id: number;
  title: string;
  cover: string;
  /** A sharper cover (ManhuaScraper 2.2.0 and later). Null or missing: use `cover`. */
  poster?: string | null;
  type: string | null;
  status: string;
  year: string | null;
  genres: string[];
  adult: boolean;
  chapters: number;
  read: number;
  unread: number;
  last_read_at: string | null;
  latest_chapter: number | null;
  /** When the series was first found on the server (1.1.0). */
  added_at?: string;
  /** When its newest chapter arrived (1.1.0). */
  updated_at?: string | null;
  next: ChapterBrief | null;
  /** In the user's own library (ManhuaScraper 2.4.0+; missing on older servers). */
  in_library?: boolean;
  /** The reader's own status, for series in My library (1.7.0; missing on older servers). */
  my_status?: ListStatus | null;
  /** Tag names, for the Library's tag filter (1.8.0; missing on older servers and offline). */
  tags?: string[];
  /**
   * When its newest chapter came out, by the chapters' own dates: "2025-11-30" or a full time; null when no
   * chapter says (1.14.0; missing on older servers and offline).
   */
  released_at?: string | null;
  /**
   * The chapter that came out last and the chapter that arrived last, as labels ("Chapter 12"), for Home's
   * rows (1.17.0; missing on older servers and offline). Null: no chapter has a date, or there are no chapters.
   */
  released_chapter?: string | null;
  arrived_chapter?: string | null;
  /** Ids of the people and companies credited on it, for the Staff and Studios filters (1.14.0). */
  people?: number[];
};

/** One choice of the Library's Staff or Studios filter (1.14.0): a name, and the ids it stands for in `SeriesCard.people`. */
export type FilterName = { name: string; ids: number[]; native?: string };
export type FilterNames = { staff: FilterName[]; studios: FilterName[] };

/** One of Discover's picks (1.23.0): what, and why ("Like X", "Winter pick"). */
export type ForYouPick = { id: number; reason: string };
export type ForYouAnswer = {
  series: ForYouPick[];
  ebooks: ForYouPick[];
  audiobooks: ForYouPick[];
  /** The mood the last weeks of reading show (guessed, never asked); null: nothing clear. */
  mood: { key: string; label: string } | null;
  season: { key: string; label: string } | null;
};
/** What the apps saw, told without asking anything: a Discover pick on screen, a series' or book's page opened. */
export type DiscoverEvent = { type: 'shown' | 'open'; item: 'series' | 'book'; id: number };

/** A person or a company behind series: author, artist, other staff, publisher (1.8.0). */
export type PersonBrief = {
  id: number;
  name: string;
  native: string | null;
  kind: 'person' | 'company';
  /** Every role on this server, the most common first: "Story", "Art", "Original publisher" ... */
  roles: string[];
  author: boolean;
  artist: boolean;
  /** Series on this server they are credited on. */
  works: number;
  /** API path of their picture, or null. */
  image: string | null;
};

/** Somebody on one series page, with what they did there. */
export type SeriesCredit = PersonBrief & { credited: string[] };

/** The filters of the people list. */
export type PeopleRole = 'author' | 'artist' | 'staff' | 'publisher';

/** One work on a person's page: a series on this server (`series_id`), or one the sites list. */
export type PersonWork = {
  series_id: number | null;
  title: string;
  /** "2018-03-04", "2018-03", "2018" or null. */
  date: string | null;
  roles: string[];
  type: string | null;
  format: string | null;
  status: string | null;
  /** On this server: its covers. */
  cover: string | null;
  poster: string | null;
  /** Elsewhere: a picture (API path) and the page on the site. */
  image: string | null;
  url: string | null;
  adult: boolean;
  chapters?: number;
  unread?: number;
  in_library?: boolean;
  my_status?: ListStatus | null;
};

export type PersonPage = Omit<PersonBrief, 'works'> & {
  alt_names: string[];
  description: string | null;
  born: string | null;
  died: string | null;
  hometown: string | null;
  years_active: string | null;
  occupations: string[];
  /** A publisher's country or kind on MangaUpdates ("Korean"). */
  company_type: string | null;
  links: { site: string; url: string }[];
  /** How many series a publisher has in all (MangaUpdates). */
  works_total: number | null;
  /** "pending": still being looked up, load again shortly. */
  details: 'ready' | 'pending' | 'off';
  works: PersonWork[];
};

/** What the Library's search finds beyond titles (1.8.0). */
export type SearchResult = {
  series: { id: number; field: 'title' | 'tag' | 'person'; text: string }[];
  people: PersonBrief[];
  people_total: number;
  tags: { name: string; count: number }[];
};

/** Which library: the user's own ("My library") or everything on the server. */
export type Scope = 'mine' | 'server';

export type ChapterItem = ChapterBrief & {
  pages: number | null;
  published_at: string | null;
};

/**
 * Rich metadata from AniList, MangaDex and MangaUpdates (looked up by the ManhuaReader server since
 * 1.0.0). Every field can be null or empty: not every series is described anywhere.
 */
export type SeriesMetadata = {
  /** Wide banner image (API path), or null. */
  banner: string | null;
  /** Main colour of the cover, "#e4a15d". */
  color: string | null;
  /** AniList average score, 0 to 100. */
  score: number | null;
  /** MangaUpdates rating out of 10. */
  rating: number | null;
  popularity: number | null;
  favourites: number | null;
  /** "2018-03-04", "2018-03" or "2018". */
  start_date: string | null;
  end_date: string | null;
  volumes: number | null;
  publishers: { name: string; type: string | null }[];
  tags: Tag[];
  characters: Person[];
  /** AniList staff, or the authors (role "Story") and artists (role "Art") without AniList. */
  staff: Person[];
  relations: Relation[];
  links: ExternalLink[];
  /** "pending": the first look-up is still running, load the series again in a minute. */
  metadata: 'ready' | 'pending' | 'off';
};

export type SeriesDetail = SeriesCard &
  Partial<SeriesMetadata> & {
    /** The reader's own rating, 1 to 100 (shown out of 10), or null. ManhuaReader 0.9.0 and later. */
    my_rating?: number | null;
    /** Everyone credited, once each, with their person pages (1.8.0). */
    credits?: SeriesCredit[];
    description: string | null;
    authors: string[];
    artists: string[];
    alt_titles: string[];
    url: string | null;
    total_chapters: number;
    chapter_list: ChapterItem[];
  };

export type Page = {
  index: number;
  width: number | null;
  height: number | null;
  url: string;
};

export type ChapterDetail = {
  id: number;
  series_id: number;
  series_title: string;
  number: number;
  title: string | null;
  volume?: string | null;
  label: string;
  version: string;
  pages: Page[];
  prev: ChapterBrief | null;
  next: ChapterBrief | null;
  progress: Progress | null;
};

export type Update = ChapterBrief & {
  series_id: number;
  series_title: string;
  cover: string;
  poster?: string | null;
  downloaded_at: string | null;
  in_library?: boolean;
};

/** The chapters of one series that arrived on one day (the agenda's past). */
export type ReleaseGroup = {
  series_id: number;
  series_title: string;
  cover: string;
  poster?: string | null;
  adult: boolean;
  in_library: boolean;
  /** When the last of them arrived. */
  at: string;
  count: number;
  first: ChapterBrief;
  last: ChapterBrief;
  unread: number;
};
export type ReleaseDay = { day: string; items: ReleaseGroup[] };
/** `before` is the cursor for the page before this one, null when this is the first day there is. */
export type ReleasePage = { days: ReleaseDay[]; more: boolean; before: string | null };

export type ServerInfo = {
  app: string;
  version: string;
  /** No account yet: the first one made becomes the admin. */
  setup_required: boolean;
  authenticated: boolean;
  min_password?: number;
  /** The first account needs the setup code from the server's log (asked from outside the home network) (1.5.0). */
  setup_code_required?: boolean;
  /** Pictures load with a picture token from /api/media-token (1.5.0). */
  media_tokens?: boolean;
};

export type LoginResult = {
  token: string;
  username: string;
  user_id: number;
  role: Role;
  expires_at: string;
  version: string;
  /** The picture token that goes with this sign-in (1.5.0). */
  media_token?: string;
  media_expires_at?: string;
};

export type MediaToken = { token: string; expires_at: string };

/** A signed-in device (1.5.0). */
export type DeviceSession = {
  id: string;
  device: string | null;
  ip: string | null;
  created_at: string;
  last_used_at: string;
  /** Signed in with two-step sign-in. */
  two_factor: boolean;
  current: boolean;
};

export type TwoFactorStart = { secret: string; otpauth_url: string };

/** An entry of the security log (admins, 1.5.0). */
export type SecurityEvent = {
  id: number;
  at: string;
  user_id: number | null;
  username: string | null;
  ip: string | null;
  event: string;
  detail: string | null;
};

/** Series that show to accounts without 18+ but might be 18+ (1.5.0). */
export type AdultCheck = { series: { series_id: number; title: string; reasons: string[] }[]; checked: number };

/** Admins manage accounts and the connection to ManhuaScraper; readers only read. */
export type Role = 'admin' | 'reader';

export type User = {
  id: number;
  username: string;
  role: Role;
  admin: boolean;
  /** May see 18+ series (admins always may). */
  allow_adult: boolean;
  /** Their own choice: true/false, or null to follow the server's default. */
  show_adult: boolean | null;
  has_password: boolean;
  created_at: string;
  /** Came over from ManhuaScraper 2.x. */
  imported: boolean;
  /** Two-step sign-in is on (1.5.0). */
  two_factor?: boolean;
};

export type UserRow = User & { you: boolean; chapters_read: number; last_read_at: string | null; devices: number };

export type Me = Omit<User, 'show_adult'> & {
  version: string;
  /** Whether 18+ series show for this user right now. */
  show_adult: boolean;
  /** Their own choice, or null to follow the server's default. */
  show_adult_choice: boolean | null;
  /** The server's default for accounts that did not choose. */
  server_shows_adult: boolean;
  can_change_password: boolean;
  /** ManhuaScraper is connected (1.0.0): requests and the release calendar are there. */
  scraper?: boolean;
  /** Books and audiobooks this account can see (1.6.0); none: the apps hide Books. */
  books?: { ebooks: number; audiobooks: number };
  /** Chaptarr is connected (1.6.0): upcoming books on the Calendar. */
  chaptarr?: boolean;
  /** Recovery codes not used yet (two-step sign-in on) (1.5.0). */
  recovery_codes_left?: number | null;
  /** Admin pages work from here: home network, or signed in with two-step sign-in (1.5.0). */
  admin_here?: boolean;
  /** This request came straight from the home network (1.5.0). */
  home_network?: boolean;
  /** The language this account chose for the apps (1.24.0); null: each device's own. Missing on older servers. */
  language?: string | null;
};

export type MeUpdate = {
  show_adult?: boolean;
  reset_show_adult?: boolean;
  password?: string;
  current_password?: string;
  /** A language code (`locales/<code>.json`), or null for each device's own (1.24.0). */
  language?: string | null;
};

/** The answer to a change; `token` is set when the password changed (the old token stopped working). */
export type MeUpdated = Me & { token?: string };

/** What a library folder holds: manhua (series of chapters) or books and audiobooks (1.6.0). */
export type LibraryKind = 'comics' | 'books';

/** A folder on the server that ManhuaReader reads series (or books) from (1.0.0). */
export type LibraryFolder = { id: number; path: string; kind?: LibraryKind; added_at: string };

/** A folder in Settings › Library's folder browser (1.22.0); `library` when it already is one. */
export type ServerFolder = {
  name?: string;
  path: string;
  exists?: boolean;
  library?: { id: number; kind: LibraryKind } | null;
};

/** One step of the folder browser: the places to start from, or the folders inside `path`. */
export type FolderListing = {
  places: ServerFolder[];
  path: string | null;
  /** One level up, or null at a place. */
  parent: string | null;
  library?: { id: number; kind: LibraryKind } | null;
  /** Libraries inside this folder, or holding it: their series would show twice. */
  overlaps?: string[];
  folders: ServerFolder[];
  /** More folders than shown. */
  more: boolean;
};

export type LibraryStatus = {
  libraries: LibraryFolder[];
  scan: { running: boolean; started_at: string | null; finished_at: string | null; error: string | null; folders: number; changed: number };
  counts: {
    series: number;
    chapters: number;
    with_sidecar: number;
    orphan_progress: number;
    matched: number;
    unmatched: number;
    pending: number;
    ebooks?: number;
    audiobooks?: number;
  };
  books_scan?: { running: boolean; finished_at: string | null; error: string | null; books: number; changed: number };
  chaptarr?: { connected: boolean; at: string | null; matched: number; error: string | null };
  metadata: boolean;
};

// ---------------------------------------------------------------- books and audiobooks (1.6.0)

export type BookKind = 'ebook' | 'audiobook';

/** Where the reader is in a book: `position` is the app's own (EPUB location, PDF page, audio time). */
export type BookProgress = { position?: BookPosition | null; fraction: number; completed: boolean; updated_at: string };
export type BookPosition = { cfi?: string; page?: number; time?: number; chapter?: string };

export type BookCard = {
  id: number;
  kind: BookKind;
  title: string;
  authors: string[];
  narrators: string[];
  series: string | null;
  series_index: number | null;
  year: string | null;
  genres: string[];
  adult: boolean;
  /** Null: no cover anywhere (the app draws one). */
  cover: string | null;
  /** Seconds (audiobooks). */
  duration: number | null;
  /** Pages (PDFs). */
  pages: number | null;
  /** What the app opens: epub, pdf, audio; null: download only. */
  format: string | null;
  added_at: string;
  /** When the book came out, as exactly as known: "2019-05-07", else its year (1.14.0; missing on older servers). */
  released_at?: string | null;
  progress: BookProgress | null;
  in_library: boolean;
};

export type BookFileInfo = { index: number; name: string; format: string; size: number; duration: number | null };
export type AudioChapter = { title: string; start: number; file: number; offset: number };

export type BookDetail = BookCard & {
  subtitle: string | null;
  description: string | null;
  published: string | null;
  publisher: string | null;
  language: string | null;
  isbn: string | null;
  asin: string | null;
  files: BookFileInfo[];
  chapters: AudioChapter[];
  /** The book's folder in its library (admins only). */
  folder: string | null;
  /** The same book in the other form (its audiobook, its ebook). */
  other_formats: BookCard[];
  /** The other books of its series here, in order. */
  series_books: BookCard[];
};

/** A line of an audiobook's text and the second it is read at (an estimate: nothing listens to the audio). */
export type TextLine = { start: number; text: string; heading?: true };
/** A chapter of the text, from `start` to `end` on the audiobook's clock. */
export type TextSection = { title: string | null; start: number; end: number; lines: TextLine[] };
/** An audiobook's text to read along (1.16.0), from the same book's EPUB in the library (`ebook` null: there is none). */
export type BookText = { ebook: { id: number; title: string } | null; sections: TextSection[] };

export type ArrivedDay = { day: string; items: BookCard[] };

/** A book Chaptarr expects (Calendar). */
export type UpcomingBook = {
  id: number;
  title: string;
  author: string | null;
  series: string | null;
  kind: BookKind;
  release_date: string;
  overview: string | null;
  narrators: string[];
  has_file: boolean;
  cover: string | null;
};

/** A possible entry on MangaUpdates or AniList for a series. */
export type MatchCandidate = {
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

export type MetaIds = { anilist: number | null; mal: number | null; mangadex: string | null; mangaupdates: number | null };

export type SeriesMatch = {
  series_id: number;
  title: string;
  folder: string | null;
  matched_by: string | null;
  manual: boolean;
  ids: MetaIds;
  adult_override: boolean | null;
  candidates: MatchCandidate[];
};

export type Unmatched = { series_id: number; title: string; candidates: MatchCandidate[]; error: string | null };

/** What ManhuaScraper says about a series: still downloading, missing chapters, the next release. */
export type ScraperSeries = {
  id: number;
  title: string;
  monitored: boolean;
  missing: number;
  queued: number;
  downloading: number;
  locked: number;
  latest_chapter: number | null;
  forecast: {
    status: string;
    next_chapter: number | null;
    next_at: string | null;
    next_kind: string | null;
    rhythm: string | null;
    overdue_days: number | null;
    last_release_at: string | null;
  } | null;
};

export type RequestStatus = 'pending' | 'approved' | 'denied' | 'available';

export type SeriesRequest = {
  id: number;
  indexer: string;
  indexer_id: string;
  title: string;
  cover: string | null;
  year: string | null;
  type: string | null;
  adult: boolean;
  status: RequestStatus;
  note: string | null;
  series_id: number | null;
  requested_by: string | null;
  mine: boolean;
  created_at: string;
  decided_at: string | null;
  /** What was asked for (1.8.0; missing on older servers: a series). */
  kind?: 'comics' | BookKind;
  /** Books: the author, and the book once it is here. */
  author?: string | null;
  book_id?: number | null;
};

/** A series found on one of ManhuaScraper's metadata sites, to ask for. */
export type Discovered = {
  /** The site it is asked for on (mangaupdates, mangadex, pornhwadb …) and its id there. */
  indexer: string;
  indexer_id: string;
  title: string;
  alt_titles: string[];
  year: string | null;
  type: string | null;
  /** A picture on the web, or a path on this server (a site that only shows its pictures on its own pages). */
  cover: string | null;
  adult: boolean;
  url: string;
  series_id: number | null;
  request: { id: number; status: RequestStatus; mine: boolean } | null;
  /** 1.18.0: the site's name, and the other sites that have the same series. */
  source?: string;
  also?: string[];
  description?: string | null;
  latest_chapter?: number | null;
  /** ManhuaScraper has it already, but it is not readable here yet. */
  in_scraper?: boolean;
};

/** A metadata site that was searched: `ok` false when it did not answer. */
export type DiscoverSource = { key: string; name: string; ok: boolean; found: number };

/** A search for a series to ask for (1.18.0). `own`: ManhuaScraper did not answer, the server searched MangaUpdates itself. */
export type DiscoverAnswer = { results: Discovered[]; sources: DiscoverSource[]; own: boolean };

/** A book or audiobook Chaptarr's lookup found, to ask for (1.10.0). */
export type DiscoveredBook = {
  indexer: 'chaptarr-ebook' | 'chaptarr-audiobook';
  indexer_id: string;
  kind: BookKind;
  title: string;
  author: string | null;
  foreign_author_id: string | null;
  year: string | null;
  type: string;
  cover: string | null;
  overview: string | null;
  adult: boolean;
  /** Already here. */
  book_id: number | null;
  request: { id: number; status: RequestStatus; mine: boolean } | null;
};

export type CalendarEntry = {
  title: string;
  /** released (came out), known (a date the site gave), estimate (from the series' rhythm), late (owed). */
  kind: 'released' | 'known' | 'estimate' | 'late' | string;
  at: string;
  status: string;
  numbers?: number[];
  confidence?: 'high' | 'medium' | 'low' | string;
  due?: boolean;
  overdue_days?: number | null;
  downloaded?: number;
  series_id: number | null;
  scraper_series_id: number;
  cover: string | null;
};

export type WatchItem = {
  title: string;
  status: 'delayed' | 'hiatus' | string;
  series_id: number | null;
  scraper_series_id: number;
  cover: string | null;
  overdue_days?: number | null;
  last_release_at?: string | null;
  next_chapter?: number | null;
};

export type ReleaseCalendar = {
  connected: boolean;
  start?: string;
  end?: string;
  now?: string;
  entries: CalendarEntry[];
  /** Series that are late (delayed) or on a break (hiatus). */
  watch: WatchItem[];
};

/** The list sites a reader can link (ManhuaReader 0.9.0 and later). */
export type ListService = 'anilist' | 'mal';
export type ListStatus = 'reading' | 'planning' | 'completed' | 'paused' | 'dropped';
/** What syncs with one linked account: everything, everything but 18+ series, or 18+ series only (1.19.0). */
export type ListContent = 'all' | 'safe' | 'adult';
/**
 * Which linked account a call is about: its id (1.19.0, several accounts of one site), or the site, which
 * means the reader's first account there (and is all a server before 1.19.0 understands).
 */
export type ListRef = ListService | number;

/** An admin registers ManhuaReader once on each site; the secret itself is never sent back. */
export type ListSiteSettings = {
  client_id: string;
  client_secret_set: boolean;
  ready: boolean;
  /** The redirect URL sent to the site: the registered one when an admin saved it, else callback_url. */
  redirect_url: string;
  /** What the admin saved as registered on the site ('' = this server's own callback) (1.2.1). */
  registered_url?: string;
  /** This server's own way back (1.2.1). */
  callback_url?: string;
  /** AniList's page that shows the code to copy (null on MyAnimeList) (1.2.1). */
  pin_url?: string | null;
  /** Readers paste what the site gives them, because it can't send them back here by itself (1.2.1). */
  paste?: boolean;
};

/** Where to send the reader to allow ManhuaReader; `paste`: they come back with an address or code to paste. */
export type ListLinkStart = { url: string; paste?: boolean; redirect?: string };

/** Server settings (admins). The API key itself is never sent back. */
export type ServerSettings = {
  scraper_url: string;
  scraper_api_key_set: boolean;
  scraper_api_key_hint: string | null;
  show_adult_default: boolean;
  /** Metadata from AniList, MangaUpdates and MangaDex is looked up (1.0.0). */
  metadata?: boolean;
  libraries?: LibraryFolder[];
  /** What to paste into ManhuaScraper's Settings, Reader apps, so new chapters show up at once. */
  library_hook?: { url: string; secret: string };
  /** The address readers open ManhuaReader at, for the list sites' way back ('' = the one in use). */
  public_url?: string;
  lists?: Record<ListService, ListSiteSettings>;
  /** Chaptarr, optional (1.6.0); the key itself is never sent back. */
  chaptarr_url?: string;
  chaptarr_api_key_set?: boolean;
  chaptarr_api_key_hint?: string | null;
  /** Admin pages from outside the home network: with two-step sign-in, or never (1.5.0). */
  admin_remote?: 'two_factor' | 'never';
  /** Folders libraries may be in ([] = anywhere) (1.5.0). */
  library_roots?: string[];
};

export type SettingsUpdate = {
  scraper_url?: string;
  scraper_api_key?: string;
  show_adult_default?: boolean;
  metadata?: boolean;
  public_url?: string;
  admin_remote?: 'two_factor' | 'never';
  anilist_client_id?: string;
  anilist_client_secret?: string;
  anilist_redirect_url?: string;
  mal_client_id?: string;
  mal_client_secret?: string;
  mal_redirect_url?: string;
  chaptarr_url?: string;
  chaptarr_api_key?: string;
};

export type ListSyncSummary = {
  at: string;
  entries: number;
  matched: number;
  unmatched: number;
  added: number;
  listed: number;
  read_here: number;
  read_there: number;
  rated_here: number;
  rated_there: number;
  /** 18+ entries left alone (18+ switched off for this list). */
  skipped_adult?: number;
  /** Entries that aren't 18+, left alone because this account is for 18+ only (1.19.0). */
  skipped_other?: number;
};

/** One linked account (or a site not linked yet) for the signed-in reader: how it syncs. */
export type ListLink = {
  /** The account's id (null: the site isn't linked; missing: a server before 1.19.0). */
  id?: number | null;
  service: ListService;
  name: string;
  /** An admin has set the site up on this server. */
  available: boolean;
  /** The site can't send the reader back here by itself: they paste the address or code it gives them (1.2.1). */
  paste?: boolean;
  linked: boolean;
  /** The reader's name on the site. */
  account: string | null;
  /** How many accounts of this site the reader linked (1.19.0). */
  accounts?: number;
  linked_at: string | null;
  last_sync_at: string | null;
  last_error: string | null;
  last_summary: ListSyncSummary | null;
  entries: number;
  /** Entries on the list that aren't on this server. */
  unmatched: number;
  import_statuses: ListStatus[];
  sync_progress: boolean;
  sync_ratings: boolean;
  add_to_list: boolean;
  /** Off: 18+ series are left out of this list's sync, both ways. */
  sync_adult?: boolean;
  /** What syncs with this account (1.19.0); older servers only have `sync_adult`. */
  content?: ListContent;
};

export type ListEntry = {
  remote_id: number;
  title: string;
  cover: string | null;
  url: string;
  status: ListStatus | null;
  progress: number;
  score: number | null;
  total_chapters: number | null;
  series_id: number | null;
  series_title: string | null;
  matched_by: string | null;
};

/** A search result on a list site. */
export type ListMedia = {
  remote_id: number;
  title: string;
  alt_titles: string[];
  cover: string | null;
  total_chapters: number | null;
  status: ListStatus | null;
  progress: number;
  score: number | null;
  year?: number | null;
  format?: string | null;
};

/** What one list says about a series. */
export type SeriesListInfo = {
  /** The linked account's id (1.19.0; null when the site isn't linked). */
  id?: number | null;
  /** The reader's name on the site (1.19.0). */
  account?: string | null;
  service: ListService;
  name: string;
  available: boolean;
  linked: boolean;
  remote_id: number | null;
  url: string | null;
  /** "id", "title", "manual", or "none" (the reader said it isn't on this site). */
  matched_by: string | null;
  on_list: boolean;
  title: string | null;
  status: ListStatus | null;
  progress: number | null;
  score: number | null;
  total_chapters: number | null;
  /** An 18+ series and the reader left 18+ out of this list: nothing syncs for it. */
  adult_off?: boolean;
  /** Why nothing syncs for it with this account: it is 18+ and those are left out, or it isn't and the account is for 18+ only (1.19.0). */
  left_out?: 'adult' | 'other' | null;
};

export type SeriesLists = { rating: number | null; lists: SeriesListInfo[] };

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
  ) {}

  withToken(token: string | null): Client {
    return new Client(this.server, token, this.fetchImpl, this.media);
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

  async request<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.url(path), {
        method: init.method ?? 'GET',
        headers: this.headers(init.body !== undefined),
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: init.signal,
      });
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
      throw new ApiError(t('Can\'t reach {server}. Check the address and your connection.', { server: this.server }), 0);
    }
    if (!res.ok) throw await errorOf(res);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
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

  /** The user's own settings: 18+ choice, password. */
  updateMe(body: MeUpdate): Promise<MeUpdated> {
    return this.request('/api/me', { method: 'PUT', body });
  }

  /** The server library (series with downloaded chapters), or with `scope: 'mine'` the user's own. */
  library(scope: Scope = 'server', all = false): Promise<SeriesCard[]> {
    return this.request(`/api/library?scope=${scope}${all ? '&all=true' : ''}`);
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
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return this.request(`/api/for-you?limit=${limit}&today=${today}`);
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
  releases(before?: string, days = 14): Promise<ReleasePage> {
    const tz = -new Date().getTimezoneOffset();
    return this.request(`/api/releases?days=${days}&tz=${tz}${before ? `&before=${before}` : ''}`);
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

  /** With `offset`, the server finishes a chapter only when `completed` says so (a long last page is not read at its top). */
  saveProgress(chapterId: number, page: number, pages?: number | null, completed?: boolean, offset?: number | null): Promise<Progress> {
    return this.request(`/api/progress/${chapterId}`, {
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

  addUser(body: { username: string; password: string; role: Role; allow_adult: boolean }): Promise<UserRow> {
    return this.request('/api/users', { method: 'POST', body });
  }

  updateUser(id: number, body: { username?: string; password?: string; role?: Role; allow_adult?: boolean; reset_two_factor?: boolean }): Promise<UserRow> {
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
    return this.request('/api/admin/library/scan', { method: 'POST', body: { wait } });
  }

  unmatched(): Promise<Unmatched[]> {
    return this.request('/api/admin/matches');
  }

  seriesMatch(seriesId: number, q?: string): Promise<SeriesMatch> {
    return this.request(`/api/series/${seriesId}/match${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  }

  /** Use these entries for the series' metadata, or none (`none`), or find them again (`auto`). */
  setSeriesMatch(seriesId: number, body: Partial<MetaIds> | { none: true } | { auto: true }): Promise<{ ok: boolean; metadata: string }> {
    return this.request(`/api/series/${seriesId}/match`, { method: 'PUT', body });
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
    const found = await this.request<DiscoverAnswer | Discovered[]>(`/api/discover?q=${encodeURIComponent(q)}&sources=all`);
    return Array.isArray(found) ? { results: found, sources: [], own: false } : found;
  }

  /**
   * `connected`: ManhuaScraper is there (series); `books`: Chaptarr is (1.10.0); `sources`: the metadata
   * sites a series search looks on (1.18.0; empty while ManhuaScraper doesn't say).
   */
  requests(): Promise<{ connected: boolean; books?: boolean; sources?: { key: string; name: string }[]; requests: SeriesRequest[] }> {
    return this.request('/api/requests');
  }

  discoverBooks(q: string, kind: BookKind): Promise<DiscoveredBook[]> {
    return this.request(`/api/discover/books?q=${encodeURIComponent(q)}&kind=${kind}`);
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
  calendar(start?: string, end?: string, scope: Scope = 'server'): Promise<ReleaseCalendar> {
    const q = [start ? `start=${start}` : '', end ? `end=${end}` : '', scope === 'mine' ? 'scope=mine' : ''].filter(Boolean).join('&');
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
    return this.request(`/api/lists/${ref}/sync`, { method: 'POST' });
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

  upcomingBooks(start?: string, end?: string): Promise<{ connected: boolean; items: UpcomingBook[]; error?: string }> {
    const q = new URLSearchParams();
    if (start) q.set('start', start);
    if (end) q.set('end', end);
    return this.request(`/api/books/upcoming${q.size ? `?${q}` : ''}`);
  }

  saveBookProgress(id: number, body: { position?: BookPosition | null; fraction: number; completed?: boolean }, keepalive = false): Promise<BookProgress> {
    if (keepalive) {
      // the page is closing: fetch must outlive it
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
  bookFileUrl(id: number, index: number, download = false): string {
    return this.imageUrl(`/api/books/${id}/files/${index}${download ? '?download=1' : ''}`);
  }
}
