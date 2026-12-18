/**
 * How the reader starts, by the kind of series (1.36.0): manga a page at a time from right to left,
 * manhwa and manhua as one long strip, anything else as the reader chose. A series the reader switched
 * in the reader keeps its own mode and direction.
 */
export type ReadingMode = 'vertical' | 'paged';
export type Direction = 'ltr' | 'rtl';

/** The kinds a default is chosen for. "other" is every series whose kind isn't known or is none of these. */
export type ComicKind = 'manga' | 'manhwa' | 'manhua' | 'other';
export const COMIC_KINDS: readonly ComicKind[] = ['manga', 'manhwa', 'manhua', 'other'];

/** How the reader opens: one long strip, pages left to right, or pages right to left. */
export type ReaderStart = 'vertical' | 'paged' | 'paged-rtl';
export type ReaderStarts = Record<ComicKind, ReaderStart>;

export const DEFAULT_STARTS: ReaderStarts = { manga: 'paged-rtl', manhwa: 'vertical', manhua: 'vertical', other: 'vertical' };

/** The kind of a series from its type as the metadata sites send it ("Manhwa", "MANGA", "Webtoon" ...). */
export function kindOf(type: string | null | undefined): ComicKind {
  const v = (type ?? '').trim().toLowerCase();
  if (v === 'manga' || v === 'doujinshi') return 'manga';
  // webtoons are Korean comics drawn for scrolling, as manhwa are
  if (v === 'manhwa' || v === 'webtoon') return 'manhwa';
  if (v === 'manhua') return 'manhua';
  return 'other';
}

export function startOf(mode: ReadingMode, direction: Direction): ReaderStart {
  return mode === 'vertical' ? 'vertical' : direction === 'rtl' ? 'paged-rtl' : 'paged';
}

/** The reader's mode and direction for one series: its own choice where it has one, else its kind's default. */
export function readerSetup(
  starts: ReaderStarts,
  own: { mode?: ReadingMode; direction?: Direction },
  type: string | null | undefined,
): { mode: ReadingMode; direction: Direction } {
  const start = starts[kindOf(type)] ?? DEFAULT_STARTS.other;
  return {
    mode: own.mode ?? (start === 'vertical' ? 'vertical' : 'paged'),
    direction: own.direction ?? (start === 'paged-rtl' ? 'rtl' : 'ltr'),
  };
}

/**
 * The defaults from what was saved: the kinds' own once chosen; before 1.36.0 there was one mode and one
 * direction for everything, which now stays the default for series of no known kind.
 */
export function savedStarts(saved: Partial<ReaderStarts> | undefined, legacy: { mode?: unknown; direction?: unknown }): ReaderStarts {
  const ok = (v: unknown): v is ReaderStart => v === 'vertical' || v === 'paged' || v === 'paged-rtl';
  const out = { ...DEFAULT_STARTS };
  if (legacy.mode === 'vertical' || legacy.mode === 'paged') out.other = startOf(legacy.mode, legacy.direction === 'rtl' ? 'rtl' : 'ltr');
  for (const k of COMIC_KINDS) if (ok(saved?.[k])) out[k] = saved[k];
  return out;
}
