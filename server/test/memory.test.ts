/** 1.51.1: a big library must fit in memory once, not twice (the server ran out of memory and started again). */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { cbz } from './fixtures.ts';
import { type Reader, readerServer } from './helpers.ts';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;
const turn = () => new Promise((r) => setImmediate(r));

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
