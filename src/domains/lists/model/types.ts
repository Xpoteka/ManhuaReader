/** The lists domain's data as the ManhuaReader server sends it (moved from src/shared/api/client.ts). */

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
