/** The account domain's data as the ManhuaReader server sends it (moved from src/shared/api/client.ts). */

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

export type UserRow = User & {
  /** What they ask for is added at once, without an admin's yes (admins always; 1.38.0, missing on older servers). */
  can_download?: boolean;
  /** Set for this account, or null: follows the server's default. */
  can_download_choice?: boolean | null;
  you: boolean;
  chapters_read: number;
  last_read_at: string | null;
  devices: number;
};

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
  /** Series and books in their library (1.50.0; older servers don't say). */
  on_shelf?: number;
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

/** A reader's totals (1.31.0, GET /api/me/stats): what the cultivation realm is made of. */
export type ReadingStats = {
  /** Chapters read (marked read counts too). */
  chapters_read: number;
  /** Series read to their end (finished series, every chapter read). */
  series_finished: number;
  /** The most chapters read in one sitting (each finished within 30 minutes of the one before), and how long it took. */
  longest_sitting: { minutes: number; chapters: number };
  /** The first progress saved; null: nothing read yet. */
  reading_since: string | null;
};
