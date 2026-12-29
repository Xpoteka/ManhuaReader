import { describe, expect, test } from 'vitest';

import { genreKey, genreName, oneOfEach } from './genres';

describe('one name per genre', () => {
  test('case, spaces, hyphens and the long form are the same genre', () => {
    for (const v of ['Sci-fi', 'Sci-Fi', 'sci fi', 'SciFi', 'Science Fiction']) {
      expect(genreKey(v)).toBe('scifi');
      expect(genreName(v)).toBe('Sci-Fi');
    }
    expect(genreName('slice-of-life')).toBe('Slice of Life');
  });
  test('close is not the same, and an unknown one stays as written', () => {
    expect(genreKey('Shounen')).not.toBe(genreKey('Shounen Ai'));
    expect(genreName('LitRPG')).toBe('LitRPG');
    expect(genreKey('修仙')).toBe('修仙');
    expect(oneOfEach(['Sci-fi', 'Action', 'Sci-Fi', 'LitRPG', 'litrpg'])).toEqual(['Sci-Fi', 'Action', 'LitRPG']);
  });
});
