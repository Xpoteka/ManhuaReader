import { describe, expect, it } from 'vitest';

import { brokeThrough, REALMS, realmOf } from './realm';

describe('realmOf', () => {
  it('starts as a Mortal', () => {
    expect(realmOf(0)).toEqual({ index: 0, key: 'mortal', next: 'qi', toNext: 100, progress: 0 });
  });

  it('each realm begins at its own count of chapters read', () => {
    expect(realmOf(99).key).toBe('mortal');
    expect(realmOf(100).key).toBe('qi');
    expect(realmOf(499).key).toBe('qi');
    expect(realmOf(500).key).toBe('foundation');
    expect(realmOf(1_500).key).toBe('core');
    expect(realmOf(5_000).key).toBe('soul');
    expect(realmOf(15_000).key).toBe('ascension');
    expect(REALMS.map((r) => r.key)).toEqual(['mortal', 'qi', 'foundation', 'core', 'soul', 'ascension']);
  });

  it('says how far to the next realm', () => {
    expect(realmOf(300)).toEqual({ index: 1, key: 'qi', next: 'foundation', toNext: 200, progress: 0.5 });
  });

  it('the top realm has nothing above it', () => {
    expect(realmOf(40_000)).toEqual({ index: 5, key: 'ascension', next: null, toNext: 0, progress: 1 });
  });

  it('nonsense counts as nothing read', () => {
    expect(realmOf(-5).key).toBe('mortal');
    expect(realmOf(Number.NaN).key).toBe('mortal');
    expect(realmOf(100.7).key).toBe('qi');
  });
});

describe('brokeThrough', () => {
  it('a higher realm than the one last shown is a breakthrough', () => {
    expect(brokeThrough(1, 2)).toBe(true);
    expect(brokeThrough(2, 2)).toBe(false);
    expect(brokeThrough(3, 2)).toBe(false); // chapters marked unread: no celebration going down
  });

  it('the first time, only a realm above Mortal', () => {
    expect(brokeThrough(null, 0)).toBe(false);
    expect(brokeThrough(null, 3)).toBe(true);
  });
});
