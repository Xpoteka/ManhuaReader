import { expect, test } from 'vitest';

import type { PersonWork, SeriesCredit } from './types';
import type { SeriesCard } from '@/domains/series/model/types';
import { applyView, activeFilters, DEFAULT_VIEW, filterChoices, matches, NO_FILTERS } from '@/domains/library/model/library';
import { careerLine, creditFacts, initialsOf, personFacts, rolesLine, staffCredits, timeline, workLine } from './people';

const credit = (id: number, name: string, extra: Partial<SeriesCredit> = {}): SeriesCredit => ({
  id,
  name,
  native: null,
  kind: 'person',
  roles: [],
  author: false,
  artist: false,
  works: 1,
  image: null,
  credited: [],
  ...extra,
});

const work = (title: string, date: string | null, series_id: number | null = null): PersonWork => ({
  series_id,
  title,
  date,
  roles: ['Story'],
  type: 'Manhwa',
  format: null,
  status: null,
  cover: null,
  poster: null,
  image: null,
  url: null,
  adult: false,
});

test('initials', () => {
  expect(initialsOf('Writer A')).toBe('WA');
  expect(initialsOf('Chugong')).toBe('C');
  expect(initialsOf('Seong-Rak Jang')).toBe('SJ');
  expect(initialsOf('DUBU (Redice Studio)')).toBe('D');
  expect(initialsOf('추공')).toBe('추');
});

test('roles line', () => {
  expect(rolesLine({ kind: 'person', roles: ['Story', 'Art'], author: true, artist: true })).toBe('Story and art');
  expect(rolesLine({ kind: 'person', roles: ['Story', 'Lettering'], author: true, artist: false })).toBe('Story, Lettering');
  expect(rolesLine({ kind: 'person', roles: ['Translator (English)'], author: false, artist: false })).toBe('Translator (English)');
  expect(rolesLine({ kind: 'company', roles: [], author: false, artist: false })).toBe('Publisher');
});

test('credits become Details facts and the Staff row', () => {
  const list = [
    credit(1, 'Tran', { credited: ['Translator'] }),
    credit(2, 'Writer', { author: true }),
    credit(3, 'Both', { author: true, artist: true }),
    credit(4, 'Daum', { kind: 'company' }),
  ];
  expect(creditFacts(list).map((f) => [f.label, f.people.map((p) => p.name)])).toEqual([
    ['Authors', ['Writer', 'Both']],
    ['Artist', ['Both']],
    ['Publisher', ['Daum']],
  ]);
  expect(staffCredits(list).map((p) => p.name)).toEqual(['Writer', 'Both', 'Tran']);
  expect(creditFacts(undefined)).toEqual([]);
});

test('person facts', () => {
  const base = {
    born: '1985-03-04',
    died: null,
    hometown: 'Seoul',
    years_active: '2012',
    company_type: null,
    occupations: ['Writer'],
    kind: 'person' as const,
  };
  expect(personFacts(base)).toEqual(['Born Mar 4, 1985', 'From Seoul', 'Active since 2012', 'Writer']);
  expect(personFacts({ ...base, years_active: '2001–2010', born: null, hometown: null, occupations: [] })).toEqual(['Active 2001–2010']);
  expect(personFacts({ ...base, kind: 'company', company_type: 'Korean' })).toEqual([]);
});

test('timeline: years in order, undated last, newest first, only on this server', () => {
  const works = [work('B', '2020-05'), work('A', '2012'), work('C', null, 3), work('D', '2020-01', 4)];
  expect(timeline(works).map((y) => [y.year, y.works.map((w) => w.title)])).toEqual([
    ['2012', ['A']],
    ['2020', ['D', 'B']],
    [null, ['C']],
  ]);
  expect(timeline(works, true).map((y) => y.year)).toEqual(['2020', '2012', null]);
  expect(timeline(works, false, true).map((y) => [y.year, y.works.map((w) => w.title)])).toEqual([
    ['2020', ['D']],
    [null, ['C']],
  ]);
  expect(careerLine(works)).toBe('2012 – 2020, 4 works, 2 on this server');
  expect(careerLine([work('A', '2012', 1)])).toBe('2012, 1 work');
  expect(workLine({ ...work('A', null), format: 'Novel', status: 'finished' })).toBe('Novel, Finished');
});

test('the tag filter: any of the tags, also genres; counted once', () => {
  const card = (id: number, tags: string[], genres: string[] = []): SeriesCard => ({
    id,
    title: `S${id}`,
    cover: '',
    type: null,
    status: 'ongoing',
    year: null,
    genres,
    adult: false,
    chapters: 1,
    read: 0,
    unread: 1,
    last_read_at: null,
    latest_chapter: null,
    next: null,
    tags,
  });
  const list = [card(1, ['Isekai', 'Dungeon']), card(2, ['Dungeon']), card(3, [], ['Isekai']), card(4, [])];
  const f = { ...NO_FILTERS, tags: ['Isekai'] };
  expect(list.filter((s) => matches(s, f)).map((s) => s.id)).toEqual([1, 3]);
  expect(activeFilters(f)).toBe(1);
  expect(filterChoices(list).tags).toEqual([
    ['Dungeon', 2],
    ['Isekai', 1],
  ]);
  // a view saved before 1.8.0 has no tags
  const old = { ...NO_FILTERS } as Partial<typeof NO_FILTERS>;
  delete old.tags;
  expect(list.filter((s) => matches(s, old as typeof NO_FILTERS)).length).toBe(4);
  // the server's search adds series found by other names
  expect(applyView(list, DEFAULT_VIEW, 'zzz', undefined, new Set([2])).map((s) => s.id)).toEqual([2]);
});
