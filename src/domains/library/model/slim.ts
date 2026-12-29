/** The library list in its small form (server/slimlibrary.ts), and back to the cards every screen knows. */
import type { SeriesCard } from '@/domains/series/model/types';

export type SlimCard = Partial<Omit<SeriesCard, 'genres' | 'tags'>> & { id: number; genres?: number[]; tags?: number[] };
export type SlimLibrary = {
  version: string;
  since: string | null;
  names: string[];
  series: SlimCard[];
  gone?: number[];
  order?: number[];
};

/** A card with everything that was left out put back. */
export function fillCard(s: SlimCard, names: string[]): SeriesCard {
  const chapters = s.chapters ?? 0;
  const read = s.read ?? 0;
  const released_chapter = s.released_chapter ?? null;
  return {
    title: '',
    cover: `/api/series/${s.id}/cover`,
    poster: null,
    type: null,
    status: '',
    year: null,
    adult: false,
    last_read_at: null,
    latest_chapter: null,
    updated_at: null,
    released_at: null,
    in_library: false,
    my_status: null,
    people: [],
    ...s,
    chapters,
    read,
    unread: s.unread ?? chapters - read,
    released_chapter,
    arrived_chapter: s.arrived_chapter === undefined ? released_chapter : s.arrived_chapter,
    next: s.next ? { ...s.next, title: s.next.title ?? null, volume: s.next.volume ?? null, progress: s.next.progress ?? null } : null,
    genres: (s.genres ?? []).map((i) => names[i]),
    tags: (s.tags ?? []).map((i) => names[i]),
  };
}

/** The list with what changed put in; cards that did not change stay the same objects. */
export function mergeLibrary(base: SeriesCard[], a: SlimLibrary): SeriesCard[] {
  if (!a.series.length && !a.gone?.length && !a.order) return base;
  const changed = new Map(a.series.map((s) => [s.id, fillCard(s, a.names)]));
  if (!a.order) return base.map((s) => changed.get(s.id) ?? s);
  const had = new Map(base.map((s) => [s.id, s]));
  return a.order.flatMap((id) => changed.get(id) ?? had.get(id) ?? []);
}
