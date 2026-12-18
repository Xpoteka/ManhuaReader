import { describe, expect, it } from 'vitest';

import { DEFAULT_STARTS, kindOf, readerSetup, savedStarts, startOf } from './readerStart';

describe('kindOf', () => {
  it('knows the kinds the metadata sites send, whatever their case', () => {
    expect(kindOf('Manga')).toBe('manga');
    expect(kindOf('MANGA')).toBe('manga');
    expect(kindOf('Doujinshi')).toBe('manga');
    expect(kindOf('Manhwa')).toBe('manhwa');
    expect(kindOf('webtoon')).toBe('manhwa');
    expect(kindOf(' Manhua ')).toBe('manhua');
  });

  it('counts everything else, and no kind, as other', () => {
    expect(kindOf('Novel')).toBe('other');
    expect(kindOf('OEL')).toBe('other');
    expect(kindOf(null)).toBe('other');
    expect(kindOf(undefined)).toBe('other');
  });
});

describe('readerSetup', () => {
  it('starts manga paged right to left, manhwa and manhua vertical', () => {
    expect(readerSetup(DEFAULT_STARTS, {}, 'Manga')).toEqual({ mode: 'paged', direction: 'rtl' });
    expect(readerSetup(DEFAULT_STARTS, {}, 'Manhwa')).toEqual({ mode: 'vertical', direction: 'ltr' });
    expect(readerSetup(DEFAULT_STARTS, {}, 'Manhua')).toEqual({ mode: 'vertical', direction: 'ltr' });
    expect(readerSetup(DEFAULT_STARTS, {}, null)).toEqual({ mode: 'vertical', direction: 'ltr' });
  });

  it('follows the defaults the reader chose', () => {
    const starts = { ...DEFAULT_STARTS, manhua: 'paged' as const, manga: 'vertical' as const };
    expect(readerSetup(starts, {}, 'Manhua')).toEqual({ mode: 'paged', direction: 'ltr' });
    expect(readerSetup(starts, {}, 'Manga')).toEqual({ mode: 'vertical', direction: 'ltr' });
  });

  it("keeps a series' own mode and direction over its kind's", () => {
    expect(readerSetup(DEFAULT_STARTS, { mode: 'vertical' }, 'Manga')).toEqual({ mode: 'vertical', direction: 'rtl' });
    expect(readerSetup(DEFAULT_STARTS, { direction: 'ltr' }, 'Manga')).toEqual({ mode: 'paged', direction: 'ltr' });
    expect(readerSetup(DEFAULT_STARTS, { mode: 'paged', direction: 'rtl' }, 'Manhwa')).toEqual({ mode: 'paged', direction: 'rtl' });
  });
});

describe('savedStarts', () => {
  it('is the defaults when nothing was saved', () => {
    expect(savedStarts(undefined, {})).toEqual(DEFAULT_STARTS);
  });

  it("keeps an older app's one mode as the default for other series", () => {
    expect(savedStarts(undefined, { mode: 'paged', direction: 'rtl' })).toEqual({ ...DEFAULT_STARTS, other: 'paged-rtl' });
    expect(savedStarts(undefined, { mode: 'paged', direction: 'ltr' })).toEqual({ ...DEFAULT_STARTS, other: 'paged' });
  });

  it('keeps the chosen defaults and drops what is not one', () => {
    expect(savedStarts({ manga: 'paged', manhwa: 'sideways' as never }, {})).toEqual({ ...DEFAULT_STARTS, manga: 'paged' });
  });
});

describe('startOf', () => {
  it('names a mode and a direction', () => {
    expect(startOf('vertical', 'rtl')).toBe('vertical');
    expect(startOf('paged', 'ltr')).toBe('paged');
    expect(startOf('paged', 'rtl')).toBe('paged-rtl');
  });
});
