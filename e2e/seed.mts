/**
 * Builds a small library folder and a ManhuaReader 0.9 database for the end-to-end tests (and for
 * trying the app locally):
 *
 *   node e2e/seed.mts /tmp/manhuareader-e2e
 *   MANHUAREADER_DATA=/tmp/manhuareader-e2e/reader MANHUAREADER_LIBRARY=/tmp/manhuareader-e2e/library node server/main.ts
 *
 * The folder looks like ManhuaScraper 4.0.0 writes it (CBZ files, cover, manhua.json with its ids).
 * The database is one from before 1.0.0: the admin "reader" (reader-pass) has read the first page of
 * Paged Saga, keyed by ManhuaScraper's ids, so the first start shows the upgrade keeping it.
 */
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { hashPassword } from '../server/auth.ts';
import { openDb } from '../server/db.ts';
import { epub, makeBookLibrary } from '../server/test/bookfixtures.ts';
import { comicInfo, png, sidecar, writeJson, zip } from '../server/test/fixtures.ts';

export const USER = 'reader';
export const PASSWORD = 'reader-pass';

// writer, penciller and genre go into ComicInfo.xml: credits and tags without any metadata site (1.8.0)
// `out`: days since its newest chapter came out (1.14.0). Tower of Tests is the old series downloaded last:
// first in "New on the server", last in "Just released".
const SERIES: {
  title: string;
  size: [number, number];
  chapters: number;
  pages: number;
  adult: boolean;
  out: number;
  writer?: string;
  penciller?: string;
  genre?: string;
}[] = [
  {
    title: 'Tower of Tests',
    size: [720, 1800],
    chapters: 3,
    pages: 4,
    adult: false,
    out: 400,
    writer: 'Writer A',
    penciller: 'Artist B',
    genre: 'Action, Fantasy',
  },
  { title: 'Paged Saga', size: [800, 1200], chapters: 2, pages: 5, adult: false, out: 2, writer: 'Writer A', genre: 'Action' },
  { title: 'Night Garden', size: [720, 1600], chapters: 1, pages: 2, adult: true, out: 1, writer: 'Writer A' },
  { title: 'Long Strip', size: [600, 3000], chapters: 2, pages: 3, adult: false, out: 0 }, // pages much longer than a screen
];

async function main(root: string) {
  rmSync(root, { recursive: true, force: true });
  const library = join(root, 'library');
  mkdirSync(library, { recursive: true });
  const now = Date.now();
  const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let chapterId = 0;
  let pagedFirst = 0;
  for (const [k, s] of SERIES.entries()) {
    const folder = join(library, s.title);
    mkdirSync(folder);
    writeFileSync(join(folder, 'cover.png'), png(300, 450, s.title, 90 + k * 30));
    const chapters = [];
    for (let n = 1; n <= s.chapters; n++) {
      const file = `${s.title} - Ch. ${String(n).padStart(4, '0')}.cbz`;
      const pages = Array.from({ length: s.pages }, (_x, p) => ({
        name: `${String(p + 1).padStart(3, '0')}.png`,
        data: png(s.size[0], s.size[1], `${s.title} ${n}/${p}`, 60 + ((n + p) % 5) * 35),
      }));
      writeFileSync(
        join(folder, file),
        zip([
          ...pages,
          {
            name: 'ComicInfo.xml',
            data: comicInfo({
              series: s.title,
              number: n,
              age: s.adult ? 'Adults Only 18+' : undefined,
              writer: s.writer,
              penciller: s.penciller,
              genre: s.genre,
            }),
          },
        ]),
      );
      // "downloaded" one after the other, the last chapters most recently: 13 hours apart, so a series' last
      // chapter is always today and the one two before it never is, whatever time the tests run. Series are
      // a minute apart (not an hour: in the first hours after midnight UTC that put the last chapters on yesterday)
      const at = new Date(now - 13 * (s.chapters - n) * 3_600_000 - k * 60_000);
      utimesSync(join(folder, file), at, at);
      chapterId++;
      if (s.title === 'Paged Saga' && n === 1) pagedFirst = chapterId;
      // the day it came out, as ManhuaScraper writes it: a week between chapters
      // (the local day, as the app shows it: the UTC one is yesterday in the first hours after midnight east of UTC)
      const published = localDay(new Date(now - (s.out + (s.chapters - n) * 7) * 86_400_000));
      chapters.push({ file, number: n, scraper_chapter_id: chapterId, published_at: published });
    }
    writeJson(join(folder, 'manhua.json'), sidecar({ title: s.title, scraperId: k + 1, adult: s.adult, latest: s.chapters, chapters }));
  }
  // books and audiobooks (1.6.0), laid out the way Chaptarr does it
  makeBookLibrary(join(root, 'books'));
  // an audiobook there that is also here as an ebook: its text to read along while listening (1.16.0)
  const ebook = join(root, 'books', 'Matt Dinniman', "Carl's Doomsday Scenario");
  mkdirSync(ebook, { recursive: true });
  writeFileSync(join(ebook, 'carls-doomsday-scenario.epub'), epub({ title: "Carl's Doomsday Scenario", author: 'Matt Dinniman', chapters: 3 }));
  // ManhuaReader 0.9: its database before 1.0.0
  const db = openDb(join(root, 'reader', 'reader.db'), 5);
  db.prepare("INSERT INTO users (id, username, password_hash, role, allow_adult, created_at) VALUES (1, ?, ?, 'admin', 1, '2026-12-01T00:00:00Z')").run(
    USER,
    await hashPassword(PASSWORD, 1000),
  );
  db.prepare("INSERT INTO progress (user_id, chapter_id, series_id, page, pages, completed, updated_at) VALUES (1, ?, 2, 1, 5, 0, '2026-12-04T10:00:00Z')").run(
    pagedFirst,
  );
  db.prepare("INSERT INTO shelf (user_id, series_id, added_at) VALUES (1, 2, '2026-12-04T09:00:00Z')").run();
  db.close();
  console.log(`Library and database in ${root} (sign in as ${USER} / ${PASSWORD})`);
}

await main(resolve(process.argv[2] ?? '/tmp/manhuareader-e2e'));
