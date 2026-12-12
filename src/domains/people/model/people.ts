/**
 * Helpers for people and companies (1.9.0): initials, role lines, a series' credits as Details facts,
 * a person's facts and their works as a timeline. Pure functions, unit tested.
 */
import type { PersonBrief, PersonPage, PersonWork, SeriesCredit } from './types';
import { formatPartialDate } from '@/domains/series/model/metadata';
import { t, tn } from '@/shared/i18n/i18n';

/** "Writer A" -> "WA"; "Chugong" -> "C"; "추공" -> "추". */
export function initialsOf(name: string): string {
  const bare = name.replace(/\s*[([][^)\]]*[)\]]\s*$/, '').trim() || name;
  const words = bare.split(/[\s\-_.]+/).filter(Boolean);
  const letters = words.map((w) => Array.from(w)[0]).filter(Boolean);
  return (letters.length > 1 ? letters[0] + letters[letters.length - 1] : (letters[0] ?? '?')).toUpperCase();
}

/** "Story and art", "Story, Lettering", "Original publisher": what they do, for a list. */
export function rolesLine(p: Pick<PersonBrief, 'kind' | 'roles' | 'author' | 'artist'>): string {
  if (p.kind === 'company') return p.roles.length ? p.roles.slice(0, 2).join(', ') : t('Publisher');
  const main = p.author && p.artist ? t('Story and art') : p.author ? t('Story') : p.artist ? t('Art') : null;
  const rest = p.roles.filter((r) => !main || !/story|original|art|author|artist|creator|illustrat/i.test(r));
  if (main) return rest.length ? `${main}, ${rest.slice(0, 2).join(', ')}` : main;
  return p.roles.slice(0, 3).join(', ') || t('Staff');
}

/** Who wrote it, who drew it, who publishes it, from the credits of a series page (Details). */
export function creditFacts(credits: SeriesCredit[] | undefined): { label: string; people: SeriesCredit[] }[] {
  const list = credits ?? [];
  const authors = list.filter((c) => c.kind === 'person' && c.author);
  const artists = list.filter((c) => c.kind === 'person' && c.artist);
  // the original publishers first, then the ones abroad (English, French ...)
  const original = (c: SeriesCredit) => (c.credited.some((r) => /^original/i.test(r)) ? 0 : 1);
  const publishers = list.filter((c) => c.kind === 'company').sort((a, b) => original(a) - original(b));
  const out: { label: string; people: SeriesCredit[] }[] = [];
  if (authors.length) out.push({ label: authors.length === 1 ? t('Author') : t('Authors'), people: authors });
  if (artists.length) out.push({ label: artists.length === 1 ? t('Artist') : t('Artists'), people: artists });
  if (publishers.length) out.push({ label: publishers.length === 1 ? t('Publisher') : t('Publishers'), people: publishers });
  return out;
}

/** The people of a series' Staff row: everyone who isn't a company, writers and artists first. */
export function staffCredits(credits: SeriesCredit[] | undefined): SeriesCredit[] {
  const people = (credits ?? []).filter((c) => c.kind === 'person');
  const rank = (c: SeriesCredit) => (c.author || c.artist ? 0 : 1);
  return [...people].sort((a, b) => rank(a) - rank(b));
}

/** Facts for the head of a person's page: "Born Mar 4, 1985", "From Seoul", "Active since 2012" ... */
export function personFacts(p: Pick<PersonPage, 'born' | 'died' | 'hometown' | 'years_active' | 'company_type' | 'occupations' | 'kind'>): string[] {
  const out: string[] = [];
  if (p.kind === 'company') return out; // their kind is on a badge
  const born = formatPartialDate(p.born);
  const died = formatPartialDate(p.died);
  if (born && died) out.push(`${born} – ${died}`);
  else if (born) out.push(t('Born {born}', { born }));
  else if (died) out.push(t('Died {died}', { died }));
  if (p.hometown) out.push(t('From {hometown}', { hometown: p.hometown }));
  if (p.years_active) out.push(p.years_active.includes('–') ? t('Active {years_active}', { years_active: p.years_active }) : t('Active since {years_active}', { years_active: p.years_active }));
  if (p.occupations.length) out.push(p.occupations.join(', '));
  return out;
}

export type TimelineYear = { year: string | null; works: PersonWork[] };

/**
 * Works by year, in time order (the server sends them oldest first; `newestFirst` turns it round).
 * Works without a date come last, in a group of their own (year null).
 */
export function timeline(works: PersonWork[], newestFirst = false, onlyHere = false): TimelineYear[] {
  const list = onlyHere ? works.filter((w) => w.series_id !== null) : works;
  const dated = list.filter((w) => w.date);
  const undated = list.filter((w) => !w.date);
  const sorted = [...dated].sort((a, b) => a.date!.localeCompare(b.date!) || a.title.localeCompare(b.title));
  if (newestFirst) sorted.reverse();
  const out: TimelineYear[] = [];
  for (const w of sorted) {
    const y = w.date!.slice(0, 4);
    const last = out[out.length - 1];
    if (last && last.year === y) last.works.push(w);
    else out.push({ year: y, works: [w] });
  }
  if (undated.length) out.push({ year: null, works: [...undated].sort((a, b) => a.title.localeCompare(b.title)) });
  return out;
}

/** "2012 – 2024, 9 works, 3 on this server". */
export function careerLine(works: PersonWork[]): string {
  const years = works
    .map((w) => w.date?.slice(0, 4))
    .filter((y): y is string => !!y)
    .sort();
  const here = works.filter((w) => w.series_id !== null).length;
  const parts: string[] = [];
  if (years.length) parts.push(years[0] === years[years.length - 1] ? years[0] : `${years[0]} – ${years[years.length - 1]}`);
  parts.push(tn('{n} works', works.length));
  if (here !== works.length) parts.push(tn('{n} on this server', here));
  return parts.join(', ');
}

/** "Manhwa, Novel, ongoing": the small line under a work. */
export function workLine(w: PersonWork): string {
  const kind = w.format && w.format !== 'Manga' ? w.format : (w.type ?? w.format);
  const status = w.status && w.status !== 'unknown' ? w.status.charAt(0).toUpperCase() + w.status.slice(1) : null;
  return [kind, status].filter(Boolean).join(', ');
}
