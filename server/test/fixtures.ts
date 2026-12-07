/** A small library folder for the tests: CBZ files (a tiny ZIP writer), pictures, manhua.json and ComicInfo.xml. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync, deflateSync } from 'node:zlib';

/** A real (plain grey) PNG of this size; `tag` makes the bytes differ between pages, `grey` is its shade. */
export function png(width: number, height: number, tag = '', grey = 0): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const rows = Buffer.alloc(height * (width + 1), grey);
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0; // filter: none
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('tEXt', Buffer.from(`Comment\0${tag}`, 'latin1')),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A ZIP file: stored entries, or deflated ones with `deflate`. */
export function zip(entries: { name: string; data: Buffer | string; deflate?: boolean }[]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data);
    const body = e.deflate ? deflateRawSync(raw) : raw;
    const name = Buffer.from(e.name, 'utf8');
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(e.deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(e.deflate ? 8 : 0, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    central.push(cd, name);
    offset += local.length + name.length + body.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, end]);
}

export function comicInfo(f: {
  series?: string;
  number?: number;
  title?: string;
  age?: string;
  summary?: string;
  writer?: string;
  penciller?: string;
  genre?: string;
}): string {
  const tag = (k: string, v: unknown) => (v === undefined ? '' : `  <${k}>${String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</${k}>\n`);
  return `<?xml version="1.0" encoding="utf-8"?>\n<ComicInfo>\n${tag('Series', f.series)}${tag('Number', f.number)}${tag('Title', f.title)}${tag('Summary', f.summary)}${tag('Writer', f.writer)}${tag('Penciller', f.penciller)}${tag('Genre', f.genre)}${tag('AgeRating', f.age)}</ComicInfo>\n`;
}

/** A chapter as a CBZ: `pages` pictures 100x200 (the last one 100x900), named so the pages differ. */
export function cbz(label: string, pages: number, info?: Parameters<typeof comicInfo>[0], deflate = false): Buffer {
  const entries: { name: string; data: Buffer | string; deflate?: boolean }[] = [];
  for (let i = 0; i < pages; i++)
    entries.push({ name: `${String(i + 1).padStart(3, '0')}.png`, data: png(100, i === pages - 1 ? 900 : 200, `${label}/${i}`), deflate });
  if (info) entries.push({ name: 'ComicInfo.xml', data: comicInfo(info), deflate });
  return zip(entries);
}

type SideChapter = { file: string; number: number; title?: string | null; scraper_chapter_id?: number; published_at?: string };
export function sidecar(s: {
  title: string;
  scraperId?: number;
  adult?: boolean;
  ids?: Record<string, number | string | null>;
  alt?: string[];
  type?: string;
  status?: string;
  latest?: number | null;
  chapters?: SideChapter[];
}) {
  return {
    format: 'manhua-series/1',
    title: s.title,
    alt_titles: s.alt ?? [],
    ids: { anilist: null, mal: null, mangadex: null, mangaupdates: null, ...s.ids },
    adult: !!s.adult,
    status: s.status ?? 'ongoing',
    type: s.type ?? 'Manhwa',
    year: 2024,
    latest_chapter: s.latest ?? null,
    scraper: s.scraperId === undefined ? null : { series_id: s.scraperId },
    chapters: (s.chapters ?? []).map((c) => ({ title: null, volume: null, published_at: '2026-12-01T00:00:00+00:00', ...c })),
    written_by: 'ManhuaScraper 4.0.0',
  };
}

export function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2));
}

export const COVER = png(300, 450, 'cover of Tower of Tests');

/**
 * The library the tests read, laid out like ManhuaScraper 4.0.0 writes it (ids from ManhuaScraper 3.x):
 *   Night Garden (18+, 1): chapter 10 (2 pages)
 *   Paged Saga (2): chapters 20, 21 (5 pages each); MyAnimeList 2002, also called "Paged Story"
 *   Tower of Tests (3): chapters 30, 31, 32 (4 pages each), a cover.png; AniList 1003
 *   Waiting (4): nothing downloaded yet, only manhua.json
 */
export function makeLibrary(dir = mkdtempSync(join(tmpdir(), 'mr-lib-'))): string {
  const series = (folder: string) => {
    const p = join(dir, folder);
    mkdirSync(p, { recursive: true });
    return p;
  };
  let p = series('Night Garden');
  writeFileSync(join(p, 'Chapter 1.cbz'), cbz('ng1', 2, { series: 'Night Garden', number: 1, age: 'Adults Only 18+' }));
  writeJson(
    join(p, 'manhua.json'),
    sidecar({
      title: 'Night Garden',
      scraperId: 1,
      adult: true,
      ids: { anilist: 1001 },
      latest: 1,
      chapters: [{ file: 'Chapter 1.cbz', number: 1, scraper_chapter_id: 10 }],
    }),
  );
  p = series('Paged Saga');
  writeFileSync(join(p, 'Chapter 1.cbz'), cbz('ps1', 5));
  writeFileSync(join(p, 'Chapter 2.cbz'), cbz('ps2', 5, undefined, true));
  writeJson(
    join(p, 'manhua.json'),
    sidecar({
      title: 'Paged Saga',
      scraperId: 2,
      ids: { mal: 2002 },
      alt: ['Paged Story'],
      latest: 2,
      chapters: [
        { file: 'Chapter 1.cbz', number: 1, scraper_chapter_id: 20 },
        { file: 'Chapter 2.cbz', number: 2, scraper_chapter_id: 21 },
      ],
    }),
  );
  p = series('Tower of Tests');
  writeFileSync(join(p, 'cover.png'), COVER);
  for (const n of [1, 2, 3])
    writeFileSync(join(p, `Chapter ${n}.cbz`), cbz(`tt${n}`, 4, { series: 'Tower of Tests', number: n, title: n === 1 ? 'The Weakest Hunter' : undefined }));
  writeJson(
    join(p, 'manhua.json'),
    sidecar({
      title: 'Tower of Tests',
      scraperId: 3,
      ids: { anilist: 1003, mangaupdates: 50003 },
      latest: 3,
      chapters: [1, 2, 3].map((n) => ({ file: `Chapter ${n}.cbz`, number: n, title: n === 1 ? 'The Weakest Hunter' : null, scraper_chapter_id: 29 + n })),
    }),
  );
  p = series('Waiting');
  writeJson(join(p, 'manhua.json'), sidecar({ title: 'Waiting', scraperId: 4, type: 'Manhua' }));
  // Not series: another tool's folders
  mkdirSync(join(dir, '@eaDir'));
  mkdirSync(join(dir, 'empty'));
  return dir;
}
