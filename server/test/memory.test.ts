/** 1.51.1: a big library must fit in memory once, not twice (the server ran out of memory and started again). */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { cbz, sidecar, writeJson } from './fixtures.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;
const turn = () => new Promise((r) => setImmediate(r));

/** Full-library scans executed by `Library.readBase()`. */
const FULL_SCAN_RE = /FROM (?:lib_chapters|lib_series) WHERE gone_at IS NULL(?:\s+ORDER BY series_id)?$/i;

function spyFullScans(r: Reader) {
  const { db } = r.app;
  const origPrepare = db.prepare.bind(db);
  const fullScans: string[] = [];
  db.prepare = (sql: string) => {
    if (FULL_SCAN_RE.test(sql.trim())) fullScans.push(sql.trim());
    return origPrepare(sql);
  };
  return {
    fullScans,
    restore: () => {
      db.prepare = origPrepare;
    },
  };
}

let r: Reader;
before(async () => {
  const lib = mkdtempSync(join(tmpdir(), 'mr-memory-'));
  mkdirSync(join(lib, 'Tower'));
  for (const n of [1, 2]) writeFileSync(join(lib, 'Tower', `Chapter ${n}.cbz`), cbz(`Tower ${n}`, 2));
  r = await readerServer({ lib });
});
after(() => r.close());

test('a change in the library lets go of the old list before the new one is made', async () => {
  const library = r.app.library;
  const old = (() => {
    const [s] = library.allSeries();
    return { series: new WeakRef(s), chapter: new WeakRef(s.chapter_list[0]) };
  })();
  await turn();
  gc();
  assert.ok(old.chapter.deref(), 'the list is kept while nothing changed');
  await turn();

  library.touch();
  await turn();
  gc();
  assert.equal(old.series.deref(), undefined);
  assert.equal(old.chapter.deref(), undefined);
  // and it is there again when somebody asks
  assert.deepEqual(library.allSeries().map((s) => [s.title, s.chapter_list.map((c) => c.number)]), [['Tower', [1, 2]]]);
});

test('pages and non-completed progress do not rebuild readBase() after library.touch() (1.52.1)', async () => {
  const lib = mkdtempSync(join(tmpdir(), 'mr-touch-read-'));
  mkdirSync(join(lib, 'Tower'));
  for (const n of [1, 2]) writeFileSync(join(lib, 'Tower', `Chapter ${n}.cbz`), cbz(`Tower ${n}`, 4));
  const s = await readerServer({ lib, legacyIds: false });
  try {
    const { reader } = await twoUsers(s);
    const [series] = s.app.library.allSeries();
    const ch1 = series.chapter_list[0].id;
    await s.call('PUT', `/api/shelf/${series.id}`, { token: reader });

    s.app.library.touch();
    const spy = spyFullScans(s);
    try {
      const pageRes = await s.call('GET', `/api/chapters/${ch1}/pages/0`, { token: reader });
      assert.equal(pageRes.status, 200);

      const get0 = await s.call('GET', `/api/progress/${ch1}`, { token: reader });
      assert.equal(get0.status, 200);
      assert.equal(get0.body.progress, null);

      const put = await s.call('PUT', `/api/progress/${ch1}`, {
        token: reader,
        body: { page: 1, offset: 0.5, completed: false },
      });
      assert.equal(put.status, 200);
      assert.equal(put.body.page, 1);
      assert.equal(put.body.offset, 0.5);
      assert.equal(put.body.pages, 4);
      assert.equal(put.body.completed, false);

      const get1 = await s.call('GET', `/api/progress/${ch1}`, { token: reader });
      assert.equal(get1.status, 200);
      assert.equal(get1.body.progress.page, 1);
      assert.equal(get1.body.progress.offset, 0.5);
      assert.equal(get1.body.progress.pages, 4);

      // Missing chapter returns 404 without triggering readBase()
      const missingPage = await s.call('GET', '/api/chapters/999999/pages/0', { token: reader });
      assert.equal(missingPage.status, 404);
      const missingProg = await s.call('GET', '/api/progress/999999', { token: reader });
      assert.equal(missingProg.status, 404);

      assert.deepEqual(spy.fullScans, [], 'page and non-completed progress routes must not trigger readBase()');

      // Completing a chapter still advances shelf status cleanly
      const finish = await s.call('PUT', `/api/progress/${ch1}`, {
        token: reader,
        body: { page: 3, offset: 1, completed: true },
      });
      assert.equal(finish.status, 200);
      assert.equal(finish.body.completed, true);
      const row = s.app.db.prepare('SELECT status FROM shelf WHERE series_id = ?').get(series.id) as { status: string | null };
      assert.equal(row.status, 'reading');
    } finally {
      spy.restore();
    }
  } finally {
    await s.close();
  }
});

test('18+ hiding for pages and progress holds before and after library.touch() without rebuilding readBase() (1.52.1)', async () => {
  const lib = mkdtempSync(join(tmpdir(), 'mr-touch-adult-'));
  const makeFolder = (folder: string, title: string, opts: { sideAdult?: boolean; age?: string; genre?: string } = {}) => {
    mkdirSync(join(lib, folder));
    writeFileSync(
      join(lib, folder, 'Chapter 1.cbz'),
      cbz(folder, 2, opts.age || opts.genre ? { series: title, number: 1, age: opts.age, genre: opts.genre } : undefined),
    );
    if (opts.sideAdult !== undefined) {
      writeJson(join(lib, folder, 'manhua.json'), sidecar({ title, adult: opts.sideAdult, chapters: [{ file: 'Chapter 1.cbz', number: 1 }] }));
    }
  };
  makeFolder('Sidecar Adult', 'Sidecar Adult', { sideAdult: true });
  makeFolder('Comic Age Adult', 'Comic Age Adult', { age: 'Adults Only 18+' });
  makeFolder('Comic Genre Adult', 'Comic Genre Adult', { genre: 'Action, Hentai' });
  makeFolder('Override Adult', 'Override Adult');
  makeFolder('Meta Adult', 'Meta Adult');
  makeFolder('Spicy Source', 'Spicy Source', { sideAdult: true });
  makeFolder('Tame Target', 'Tame Target');

  const s = await readerServer({ lib, legacyIds: false });
  try {
    const { admin, reader } = await twoUsers(s);
    await s.call('PUT', '/api/me', { token: admin, body: { show_adult: true } });

    const byTitle = new Map(s.app.library.allSeries().map((x) => [x.title, x]));
    const overrideSeries = byTitle.get('Override Adult')!;
    const metaSeries = byTitle.get('Meta Adult')!;
    const spicySeries = byTitle.get('Spicy Source')!;
    const tameSeries = byTitle.get('Tame Target')!;

    // Set manual 18+ override on Override Adult
    const setOv = await s.call('PUT', `/api/series/${overrideSeries.id}/adult`, { token: admin, body: { adult: true } });
    assert.equal(setOv.status, 200);

    // Seed metadata-derived adult = true on Meta Adult
    s.app.db
      .prepare("INSERT INTO series_meta (series_id, data, fetched_at) VALUES (?, ?, '2026-12-01T00:00:00Z')")
      .run(metaSeries.id, JSON.stringify({ title: 'Meta Adult', alt_titles: [], genres: [], tags: [], adult: true }));
    // Trigger metadata reload for Meta Adult (via setAdult(null) or direct reload)
    s.app.metadata.setAdult(metaSeries.id, null);

    // Merge 18+ Spicy Source into non-18+ Tame Target
    const merged = await s.call('POST', '/api/admin/doubles/merge', {
      token: admin,
      body: { from: spicySeries.id, into: tameSeries.id },
    });
    assert.equal(merged.status, 200);

    const adultChapters: [string, number][] = [
      ['sidecar adult', byTitle.get('Sidecar Adult')!.chapter_list[0].id],
      ['comic age rating', byTitle.get('Comic Age Adult')!.chapter_list[0].id],
      ['comic genre', byTitle.get('Comic Genre Adult')!.chapter_list[0].id],
      ['metadata adult_override', overrideSeries.chapter_list[0].id],
      ['metadata adult flag', metaSeries.chapter_list[0].id],
      ['merged target chapter', tameSeries.chapter_list[0].id],
      ['merged spicy source chapter', spicySeries.chapter_list[0].id],
    ];

    const checkAdultHidden = async (phase: string) => {
      for (const [label, chId] of adultChapters) {
        assert.equal((await s.call('GET', `/api/chapters/${chId}/pages/0`, { token: reader })).status, 404, `${phase} page hidden: ${label}`);
        assert.equal((await s.call('GET', `/api/progress/${chId}`, { token: reader })).status, 404, `${phase} get progress hidden: ${label}`);
        assert.equal(
          (await s.call('PUT', `/api/progress/${chId}`, { token: reader, body: { page: 0, offset: 0, completed: false } })).status,
          404,
          `${phase} put progress hidden: ${label}`,
        );
        // Admin with show_adult: true still accesses it
        assert.equal((await s.call('GET', `/api/chapters/${chId}/pages/0`, { token: admin })).status, 200, `${phase} admin page: ${label}`);
        assert.equal((await s.call('GET', `/api/progress/${chId}`, { token: admin })).status, 200, `${phase} admin progress: ${label}`);
      }
    };

    // Warm cache check (before touch)
    s.app.library.allSeries();
    await checkAdultHidden('warm');

    // Cold check (after touch, must NOT rebuild readBase)
    s.app.library.touch();
    const spy = spyFullScans(s);
    try {
      await checkAdultHidden('cold');
      assert.deepEqual(spy.fullScans, [], '18+ access checks after touch() must not trigger readBase()');

      // Explicitly clearing adult on Tame Target via adult_override = false overrides inherited 18+ from merged-in Spicy Source
      s.app.metadata.setAdult(tameSeries.id, false);
      s.app.library.touch();
      const tameCh = tameSeries.chapter_list[0].id;
      const spicyCh = spicySeries.chapter_list[0].id;
      assert.equal((await s.call('GET', `/api/chapters/${tameCh}/pages/0`, { token: reader })).status, 200);
      assert.equal((await s.call('GET', `/api/progress/${tameCh}`, { token: reader })).status, 200);
      assert.equal((await s.call('GET', `/api/chapters/${spicyCh}/pages/0`, { token: reader })).status, 200);
      assert.equal((await s.call('GET', `/api/progress/${spicyCh}`, { token: reader })).status, 200);
      assert.deepEqual(spy.fullScans, [], 'overridden merged series checks after touch() must not trigger readBase()');
    } finally {
      spy.restore();
    }
  } finally {
    await s.close();
  }
});

test('merged twin chapters resolve to the shown chapter after library.touch() without rebuilding readBase() (1.52.1)', async () => {
  const lib = mkdtempSync(join(tmpdir(), 'mr-touch-merge-'));
  const makeFolder = (folder: string, title: string, numbers: number[], pages: number) => {
    mkdirSync(join(lib, folder));
    for (const n of numbers) writeFileSync(join(lib, folder, `Chapter ${n}.cbz`), cbz(`${folder} ${n}`, pages));
    writeJson(
      join(lib, folder, 'manhua.json'),
      sidecar({ title, chapters: numbers.map((n) => ({ file: `Chapter ${n}.cbz`, number: n })) }),
    );
  };
  makeFolder('Keep', 'Keep', [1, 2, 3], 4);
  makeFolder('Merged One', 'Merged One', [2, 3, 4], 8);
  makeFolder('Merged Two', 'Merged Two', [4, 5], 6);

  const s = await readerServer({ lib, legacyIds: false });
  try {
    const { admin, reader } = await twoUsers(s);
    const byTitle = new Map(s.app.library.allSeries().map((x) => [x.title, x]));
    const keep = byTitle.get('Keep')!;
    const mergedOne = byTitle.get('Merged One')!;
    const mergedTwo = byTitle.get('Merged Two')!;

    const keepCh2 = keep.chapter_list.find((c) => c.number === 2)!.id;
    const oneCh2 = mergedOne.chapter_list.find((c) => c.number === 2)!.id;
    const oneCh4 = mergedOne.chapter_list.find((c) => c.number === 4)!.id;
    const twoCh4 = mergedTwo.chapter_list.find((c) => c.number === 4)!.id;
    const twoCh5 = mergedTwo.chapter_list.find((c) => c.number === 5)!.id;

    assert.equal((await s.call('POST', '/api/admin/doubles/merge', { token: admin, body: { from: mergedOne.id, into: keep.id } })).status, 200);
    assert.equal((await s.call('POST', '/api/admin/doubles/merge', { token: admin, body: { from: mergedTwo.id, into: keep.id } })).status, 200);

    s.app.library.touch();
    const spy = spyFullScans(s);
    try {
      // Direct Library helpers also resolve merged twins without rebuilding readBase()
      assert.equal(s.app.library.shownChapter(oneCh2), keepCh2);
      assert.equal(s.app.library.shownChapter(twoCh4), oneCh4);
      assert.equal(s.app.library.shownChapter(twoCh5), twoCh5);
      assert.deepEqual(s.app.library.chapterAccess(oneCh2), { id: keepCh2, series_id: keep.id, adult: false, pages: 4 });
      assert.deepEqual(s.app.library.chapterAccess(twoCh4), { id: oneCh4, series_id: keep.id, adult: false, pages: 8 });
      assert.deepEqual(s.app.library.chapterAccess(twoCh5), { id: twoCh5, series_id: keep.id, adult: false, pages: 6 });

      // Saving progress on twin oneCh2 writes under keepCh2 with keepCh2's page count (4, not 8)
      const putTwin = await s.call('PUT', `/api/progress/${oneCh2}`, {
        token: reader,
        body: { page: 2, offset: 0.4, completed: false },
      });
      assert.equal(putTwin.status, 200);
      assert.equal(putTwin.body.page, 2);
      assert.equal(putTwin.body.pages, 4);

      const getKeep = await s.call('GET', `/api/progress/${keepCh2}`, { token: reader });
      assert.equal(getKeep.status, 200);
      assert.equal(getKeep.body.progress.page, 2);
      assert.equal(getKeep.body.progress.offset, 0.4);
      assert.equal(getKeep.body.progress.pages, 4);

      const getTwin = await s.call('GET', `/api/progress/${oneCh2}`, { token: reader });
      assert.equal(getTwin.status, 200);
      assert.deepEqual(getTwin.body.progress, getKeep.body.progress);

      // 3-way merge: twoCh4 twins onto oneCh4 (from earlier merged folder), with oneCh4's 8 pages
      const putChain = await s.call('PUT', `/api/progress/${twoCh4}`, {
        token: reader,
        body: { page: 5, offset: 0.25, completed: false },
      });
      assert.equal(putChain.status, 200);
      assert.equal(putChain.body.page, 5);
      assert.equal(putChain.body.pages, 8);

      const getOne4 = await s.call('GET', `/api/progress/${oneCh4}`, { token: reader });
      assert.equal(getOne4.status, 200);
      assert.equal(getOne4.body.progress.page, 5);
      assert.equal(getOne4.body.progress.pages, 8);

      // Unique chapter from second merged folder keeps its own id and 6 pages
      const putTwo5 = await s.call('PUT', `/api/progress/${twoCh5}`, {
        token: reader,
        body: { page: 1, offset: 0.1, completed: false },
      });
      assert.equal(putTwo5.status, 200);
      assert.equal(putTwo5.body.pages, 6);

      // Page serving on merged chapters succeeds without rebuilding readBase()
      assert.equal((await s.call('GET', `/api/chapters/${oneCh4}/pages/0`, { token: reader })).status, 200);
      assert.equal((await s.call('GET', `/api/chapters/${twoCh5}/pages/0`, { token: reader })).status, 200);
      assert.equal((await s.call('GET', `/api/chapters/${oneCh2}/pages/0`, { token: reader })).status, 200);

      assert.deepEqual(spy.fullScans, [], 'merged chapter page and progress routes must not trigger readBase()');
    } finally {
      spy.restore();
    }
  } finally {
    await s.close();
  }
});

test('POST /api/progress bulk mark-as-read warms index before shownChapter() on a cold library (1.52.1)', async () => {
  const lib = mkdtempSync(join(tmpdir(), 'mr-bulk-cold-'));
  const makeFolder = (folder: string, title: string, numbers: number[], pages: number) => {
    mkdirSync(join(lib, folder));
    for (const n of numbers) writeFileSync(join(lib, folder, `Chapter ${n}.cbz`), cbz(`${folder} ${n}`, pages));
    writeJson(
      join(lib, folder, 'manhua.json'),
      sidecar({ title, chapters: numbers.map((n) => ({ file: `Chapter ${n}.cbz`, number: n })) }),
    );
  };
  makeFolder('Regular', 'Regular', [1, 2, 3], 5);
  makeFolder('Keep', 'Keep', [1, 2], 4);
  makeFolder('Twin', 'Twin', [2, 3], 6);

  const s = await readerServer({ lib, legacyIds: false });
  try {
    const { admin, reader } = await twoUsers(s);
    const byTitle = new Map(s.app.library.allSeries().map((x) => [x.title, x]));
    const regular = byTitle.get('Regular')!;
    const keep = byTitle.get('Keep')!;
    const twin = byTitle.get('Twin')!;

    const reg1 = regular.chapter_list.find((c) => c.number === 1)!.id;
    const reg2 = regular.chapter_list.find((c) => c.number === 2)!.id;
    const keepCh2 = keep.chapter_list.find((c) => c.number === 2)!.id;
    const twinCh2 = twin.chapter_list.find((c) => c.number === 2)!.id;
    const twinCh3 = twin.chapter_list.find((c) => c.number === 3)!.id;

    assert.equal((await s.call('POST', '/api/admin/doubles/merge', { token: admin, body: { from: twin.id, into: keep.id } })).status, 200);

    const COLD_SHOWN_RE = /JOIN series_merge m ON m\.series_id = c\.series_id/i;
    const { db } = s.app;
    const origPrepare = db.prepare.bind(db);
    const coldShownQueries: string[] = [];
    db.prepare = (sql: string) => {
      if (COLD_SHOWN_RE.test(sql)) coldShownQueries.push(sql.trim());
      return origPrepare(sql);
    };

    try {
      // Cold library bulk mark-as-read with both regular and merged twin chapter IDs
      s.app.library.touch();
      const markOn = await s.call('POST', '/api/progress', {
        token: reader,
        body: { chapter_ids: [reg1, reg2, twinCh2, twinCh3], read: true },
      });
      assert.equal(markOn.status, 200);
      assert.equal(markOn.body.changed, 4);
      assert.deepEqual(coldShownQueries, [], 'visibleSeries() must warm index before shownChapter() so zero per-chapter SQLite fallback queries run');

      const rowsOn = db
        .prepare('SELECT chapter_id, completed FROM progress ORDER BY chapter_id')
        .all() as { chapter_id: number; completed: number }[];
      assert.deepEqual(
        rowsOn.map((row) => ({ ...row })),
        [reg1, reg2, keepCh2, twinCh3].sort((a, b) => a - b).map((id) => ({ chapter_id: id, completed: 1 })),
      );

      // Cold library bulk mark-as-unread also works cleanly without per-chapter SQLite fallback queries
      s.app.library.touch();
      const markOff = await s.call('POST', '/api/progress', {
        token: reader,
        body: { chapter_ids: [reg1, reg2, twinCh2, twinCh3], read: false },
      });
      assert.equal(markOff.status, 200);
      assert.equal(markOff.body.changed, 4);
      assert.deepEqual(coldShownQueries, []);

      const rowsOff = db
        .prepare('SELECT chapter_id, completed FROM progress WHERE completed = 1')
        .all() as { chapter_id: number; completed: number }[];
      assert.deepEqual(rowsOff, []);
    } finally {
      db.prepare = origPrepare;
    }
  } finally {
    await s.close();
  }
});
