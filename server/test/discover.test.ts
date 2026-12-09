/** 1.18.0: one list out of the search results of several metadata sites (discover.ts). */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { mergeFound } from '../discover.ts';
import type { ScraperFound } from '../scraper.ts';

const MU = { key: 'mangaupdates', name: 'MangaUpdates' };
const MD = { key: 'mangadex', name: 'MangaDex' };
const PH = { key: 'pornhwadb', name: 'PornhwaDB' };

function hit(indexer: string, id: string, title: string, more: Partial<ScraperFound> = {}): ScraperFound {
  return {
    indexer,
    indexer_id: id,
    title,
    alt_titles: [],
    year: null,
    type: null,
    cover: null,
    cover_proxied: false,
    url: null,
    description: null,
    latest_chapter: null,
    adult: false,
    library_id: null,
    ...more,
  };
}

describe('mergeFound', () => {
  test('the same series on two sites is one row under the first, with what the second adds', () => {
    const out = mergeFound('solo leveling', [
      { indexer: MU, found: [hit('mangaupdates', '1', 'Solo Leveling', { year: '2018', type: 'Manhwa', alt_titles: ['Na Honjaman Level Up'] })] },
      {
        indexer: MD,
        found: [
          hit('mangadex', 'a', 'Na Honjaman Level Up', {
            year: '2018',
            cover: 'https://uploads.mangadex.org/covers/a/b.jpg',
            cover_proxied: true,
            library_id: 9,
          }),
        ],
      },
    ]);
    assert.equal(out.length, 1);
    assert.deepEqual(
      [out[0].indexer, out[0].source, out[0].others],
      ['mangaupdates', 'MangaUpdates', [{ indexer: 'mangadex', indexer_id: 'a', source: 'MangaDex' }]],
    );
    assert.deepEqual([out[0].cover, out[0].cover_proxied, out[0].library_id], ['https://uploads.mangadex.org/covers/a/b.jpg', true, 9]);
  });

  test('kept apart: a novel and its comic, years far apart, two results of one site', () => {
    const out = mergeFound('solo leveling', [
      {
        indexer: MU,
        found: [
          hit('mangaupdates', '1', 'Solo Leveling', { year: '2016', type: 'Novel' }),
          hit('mangaupdates', '2', 'Solo Leveling', { year: '2018', type: 'Manhwa' }),
          hit('mangaupdates', '3', 'Solo Leveling', { year: '2018', type: 'Manhwa' }),
        ],
      },
      {
        indexer: MD,
        found: [
          hit('mangadex', 'a', 'Solo Leveling', { year: '2018', type: 'Manhwa' }),
          hit('mangadex', 'b', 'Solo Leveling', { year: '2025', type: 'Manhwa' }),
        ],
      },
    ]);
    assert.deepEqual(
      out.map((x) => [x.indexer_id, x.others.map((o) => o.indexer_id)]),
      [
        ['1', []],
        ['2', ['a']],
        ['3', []],
        ['b', []],
      ],
    );
  });

  test('best match first; near misses keep the sites own order; a result is never listed twice', () => {
    const out = mergeFound('tower', [
      { indexer: MU, found: [hit('mangaupdates', '1', 'The Towering Inferno of Tests'), hit('mangaupdates', '2', 'Tower')] },
      { indexer: MD, found: [hit('mangadex', 'a', 'Tower of God'), hit('mangadex', 'a', 'Tower of God')] },
      { indexer: PH, found: [hit('pornhwadb', 'x', 'Tower', { adult: true, year: '2024' })] },
    ]);
    assert.deepEqual(
      out.map((x) => x.indexer_id),
      ['2', 'a', '1'],
    );
    assert.deepEqual([out[0].adult, out[0].others.map((o) => o.source)], [true, ['PornhwaDB']]);
  });
});
