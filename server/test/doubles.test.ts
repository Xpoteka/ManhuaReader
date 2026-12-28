/** 1.50.0: double series, found and merged by an admin, with everything a reader has (doubles.ts). */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { findDoubles } from '../doubles.ts';
import type { SeriesIds } from '../library.ts';
import { cbz, sidecar, writeJson } from './fixtures.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

const NONE = { anilist: null, mal: null, mangadex: null, mangaupdates: null };
const s = (id: number, title: string, ids: Partial<SeriesIds['ids']> = {}, alt_titles: string[] = []): SeriesIds => ({ id, title, alt_titles, adult: false, ids: { ...NONE, ...ids } });
const groups = (list: SeriesIds[], apart: string[] = []) => findDoubles(list, new Set(apart)).map((g) => [g.ids.sort((a, b) => a - b), g.reasons.map((r) => r.kind).sort()]);

test('what looks double, and why', () => {
  assert.deepEqual(groups([s(1, 'Tower', { anilist: 5 }), s(2, 'The Tower (Official)', { anilist: 5 }), s(3, 'Other')]), [[[1, 2], ['site', 'title']]]);
  assert.deepEqual(groups([s(1, 'Tower of God'), s(2, 'Sin-ui Tap', {}, ['Tower of God'])]), [[[1, 2], ['other-title']]]);
  // a remake with a page of its own on the same site is no double, whatever its title
  assert.deepEqual(groups([s(1, 'Tower', { anilist: 5 }), s(2, 'Tower', { anilist: 6 })]), []);
  assert.deepEqual(groups([s(1, 'Tower'), s(2, 'Tower')], ['1:2']), [], 'an admin said they are not the same');
  // through a third one they are one group
  assert.deepEqual(groups([s(1, 'A one', { mal: 1 }), s(2, 'B two', { mal: 1, mangaupdates: 9 }), s(3, 'C three', { mangaupdates: 9 })]), [[[1, 2, 3], ['site', 'site']]]);
});

describe('merging', () => {
  let r: Reader;
  let admin: string;
  let reader: string;
  let keep: number;
  let gone: number;
  const chapters = async (id: number, token = reader) => (await r.call('GET', `/api/series/${id}`, { token })).body.chapter_list as { id: number; number: number; progress: { page: number; completed: boolean } | null }[];
  const get = async (path: string, token = reader) => (await r.call('GET', path, { token })).body;

  before(async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-doubles-'));
    const folder = (name: string, title: string, numbers: number[], pages: number, more: Partial<Parameters<typeof sidecar>[0]> = {}) => {
      mkdirSync(join(lib, name));
      for (const n of numbers) writeFileSync(join(lib, name, `Chapter ${n}.cbz`), cbz(`${name} ${n}`, pages));
      writeJson(join(lib, name, 'manhua.json'), sidecar({ title, chapters: numbers.map((n) => ({ file: `Chapter ${n}.cbz`, number: n })), ...more }));
    };
    folder('tower', 'Tower', [1, 2, 3], 4, { scraperId: 1, ids: { anilist: 5 } });
    folder('tower official', 'Tower (Official)', [2, 3, 4], 8, { scraperId: 2, ids: { anilist: 5 } });
    folder('spicy', 'Spicy', [1], 2, { adult: true });
    folder('tame', 'Tame', [1, 2], 2);
    r = await readerServer({ lib });
    ({ admin, reader } = await twoUsers(r));
    const all = (await get('/api/library')) as { id: number; title: string }[];
    keep = all.find((x) => x.title === 'Tower')!.id;
    gone = all.find((x) => x.title === 'Tower (Official)')!.id;
  });
  after(() => r.close());

  test('only an admin sees and merges them, and nothing merges by itself', async () => {
    assert.equal((await r.call('GET', '/api/admin/doubles', { token: reader })).status, 403);
    assert.equal((await r.call('POST', '/api/admin/doubles/merge', { token: reader, body: { from: gone, into: keep } })).status, 403);
    const { groups, merged } = await get('/api/admin/doubles', admin);
    assert.equal(merged.length, 0);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0].series.map((x: { id: number }) => x.id).sort(), [keep, gone].sort());
    assert.match(groups[0].series[0].folder, /tower/);
  });

  test('chapters, places, rating and My library move along, a chapter both have shows once; undo brings both back', async () => {
    const theirs = await chapters(gone);
    const mine = await chapters(keep);
    const [t2, t3, t4] = theirs;
    const put = (id: number, body: object) => r.call('PUT', `/api/progress/${id}`, { token: reader, body });
    await put(mine[1].id, { page: 1, completed: false, offset: 0 }); // chapter 2 here: page 2 of 4
    await put(t2.id, { page: 7, completed: true, offset: 1 }); // read to its end there
    await put(t3.id, { page: 4, completed: false, offset: 0.5 }); // half of 8 pages
    await put(t4.id, { page: 2, completed: false, offset: 0.25 });
    await r.call('PUT', `/api/shelf/${gone}`, { token: reader });
    assert.equal((await r.call('PUT', `/api/series/${gone}/rating`, { token: reader, body: { score: 80 } })).status, 200);
    const stats = (await get('/api/me/stats')).chapters_read;

    const done = await r.call('POST', '/api/admin/doubles/merge', { token: admin, body: { from: gone, into: keep } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.groups.length, 0);
    assert.deepEqual(done.body.merged.map((m: { series_id: number; into_id: number }) => [m.series_id, m.into_id]), [[gone, keep]]);

    const now = await chapters(keep);
    assert.deepEqual(now.map((c) => c.number), [1, 2, 3, 4]);
    assert.deepEqual(now.map((c) => c.id), [mine[0].id, mine[1].id, mine[2].id, t4.id]);
    assert.deepEqual(now.map((c) => c.progress && [c.progress.page, c.progress.completed]), [null, [3, true], [2, false], [2, false]]);
    const cards = (await get('/api/library')) as { id: number; in_library: boolean; chapters: number }[];
    assert.equal(cards.find((c) => c.id === gone), undefined);
    assert.deepEqual([cards.find((c) => c.id === keep)!.in_library, cards.find((c) => c.id === keep)!.chapters], [true, 4]);
    assert.equal((await get(`/api/series/${keep}`)).my_rating ?? (await get(`/api/series/${keep}`)).rating, 80);
    assert.equal((await get('/api/me/stats')).chapters_read, stats, 'nothing counts twice');

    // the chapter of the other folder opens with its own pages; an old address of a double one opens the one that shows
    assert.equal((await get(`/api/chapters/${t4.id}`)).pages.length, 8);
    assert.deepEqual([(await get(`/api/chapters/${t2.id}`)).id, (await get(`/api/chapters/${t2.id}`)).series_id], [mine[1].id, keep]);
    assert.equal((await r.call('GET', `/api/chapters/${t4.id}/pages/0`, { token: reader })).status, 200);
    // an app that saved it under its old number still keeps its place there
    await put(t3.id, { page: 3, completed: true, offset: 1 });
    assert.equal((await chapters(keep))[2].progress?.completed, true);
    // the agenda and the updates name the series that shows, once a day
    const day = (await get('/api/releases')).days[0].items.filter((g: { series_id: number }) => [keep, gone].includes(g.series_id));
    assert.deepEqual(day.map((g: { series_id: number; count: number }) => [g.series_id, g.count]), [[keep, 4]]);
    assert.ok((await get('/api/updates?scope=mine')).some((u: { id: number; series_id: number }) => u.id === t4.id && u.series_id === keep));
    // for the apps: where their saved chapters belong
    const moved = await get('/api/merged');
    assert.deepEqual(moved.series, [{ from: gone, to: keep, title: 'Tower' }]);
    assert.deepEqual(moved.chapters.sort((a: { from: number }, b: { from: number }) => a.from - b.from), [{ from: t2.id, to: mine[1].id }, { from: t3.id, to: mine[2].id }]);
    // a scan leaves it as it is
    await r.app.library.scan();
    assert.equal((await chapters(keep)).length, 4);

    const undone = await r.call('DELETE', `/api/admin/doubles/${gone}`, { token: admin });
    assert.equal(undone.status, 200);
    assert.deepEqual((await chapters(gone)).map((c) => [c.id, c.progress?.completed ?? null]), [[t2.id, true], [t3.id, true], [t4.id, false]]);
    assert.deepEqual((await chapters(keep)).map((c) => c.number), [1, 2, 3]);
    const back = (await get('/api/library')) as { id: number; in_library: boolean }[];
    assert.deepEqual([back.find((c) => c.id === gone)!.in_library, back.find((c) => c.id === keep)!.in_library], [true, false]);
    assert.equal((await r.call('DELETE', `/api/admin/doubles/${gone}`, { token: admin })).status, 404);

    // "not the same": not suggested again
    assert.equal((await r.call('POST', '/api/admin/doubles/apart', { token: admin, body: { ids: [keep, gone] } })).body.groups.length, 0);
  });

  test('what an 18+ folder went into is 18+ too', async () => {
    const all = (await get('/api/library', admin)) as { id: number; title: string }[];
    const [spicy, tame] = ['Spicy', 'Tame'].map((t) => all.find((x) => x.title === t)?.id);
    const ids = (await get('/api/admin/doubles', admin)) && { spicy, tame };
    assert.ok(ids.tame);
    if (!ids.spicy) await r.call('PUT', '/api/me', { token: admin, body: { show_adult: true } });
    const from = ids.spicy ?? ((await get('/api/library', admin)) as { id: number; title: string }[]).find((x) => x.title === 'Spicy')!.id;
    await r.call('POST', '/api/admin/doubles/merge', { token: admin, body: { from, into: tame } });
    assert.equal((await r.call('GET', `/api/series/${tame}`, { token: reader })).status, 404);
    assert.deepEqual((await get('/api/merged')).series, []);
  });
});
