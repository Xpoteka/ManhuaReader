/** The settings domain's data as the ManhuaReader server sends it (moved from src/shared/api/client.ts). */
import type { LibraryFolder } from '@/domains/library/model/types';
import type { ListService, ListSiteSettings } from '@/domains/lists/model/types';

/** Server settings (admins). The API key itself is never sent back. */
export type ServerSettings = {
  scraper_url: string;
  scraper_api_key_set: boolean;
  scraper_api_key_hint: string | null;
  show_adult_default: boolean;
  /** Readers' asks are added without an admin's yes, unless set for the account (1.38.0). */
  can_download_default?: boolean;
  /** A book asked for has the author's other books looked for too; how many still wait for it (1.40.0). */
  whole_author?: boolean;
  /** Books not written in English are asked for in this language, English ones in English; '' leaves it to Chaptarr (1.41.0). */
  book_language?: string;
  whole_author_waiting?: number;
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
  can_download_default?: boolean;
  whole_author?: boolean;
  book_language?: string;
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
