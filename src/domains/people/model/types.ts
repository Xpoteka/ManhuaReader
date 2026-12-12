/** The people domain's data as the ManhuaReader server sends it (moved from src/shared/api/client.ts). */
import type { ListStatus } from '@/domains/lists/model/types';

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
