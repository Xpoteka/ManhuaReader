/**
 * What an ebook says about itself: the OPF package of an EPUB (title, authors, series, description,
 * language, ISBN, date, subjects, cover), a loose metadata.opf (Calibre, Readarr) or an Audiobookshelf
 * metadata.json next to the files, and a PDF's page count and Info title. Node built-ins only.
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { posix } from 'node:path';

import { readEntry, withZip } from './zip.ts';

export const EBOOK_EXT = /\.(epub|pdf|mobi|azw3?|fb2|cbz|txt)$/i;
/** What the apps can open themselves; the rest is offered as a download. */
export const READABLE = /\.(epub|pdf)$/i;

const EBOOK_TYPES: Record<string, string> = {
  epub: 'application/epub+zip',
  pdf: 'application/pdf',
  mobi: 'application/x-mobipocket-ebook',
  azw: 'application/vnd.amazon.ebook',
  azw3: 'application/vnd.amazon.ebook',
  fb2: 'application/x-fictionbook+xml',
  cbz: 'application/vnd.comicbook+zip',
  txt: 'text/plain; charset=utf-8',
};

export function ebookType(name: string): string {
  return EBOOK_TYPES[name.toLowerCase().split('.').pop() ?? ''] ?? 'application/octet-stream';
}

/** Everything a book can say about itself (each part optional). */
export type BookFacts = {
  title?: string;
  subtitle?: string;
  authors?: string[];
  narrators?: string[];
  series?: string;
  series_index?: number;
  year?: string;
  published?: string;
  publisher?: string;
  description?: string;
  language?: string;
  isbn?: string;
  asin?: string;
  genres?: string[];
  adult?: boolean;
  pages?: number;
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function unescapeXml(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** HTML descriptions (Calibre writes them) as plain text with paragraphs. */
export function plainText(html: string): string {
  return unescapeXml(
    html
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h\d)>/gi, '\n\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

type El = { tag: string; attrs: Record<string, string>; text: string };

/** Elements named `tag` (any namespace prefix) with their attributes and inner text. Good enough for OPF. */
function elements(xml: string, tag: string): El[] {
  const out: El[] = [];
  const re = new RegExp(`<((?:[\\w-]+:)?${tag})(\\s[^>]*?)?(/>|>([\\s\\S]*?)</\\1\\s*>)`, 'gi');
  for (const m of xml.matchAll(re)) {
    const attrs: Record<string, string> = {};
    for (const a of (m[2] ?? '').matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g))
      attrs[a[1].toLowerCase().replace(/^[\w-]+:(?!$)/, '')] = unescapeXml(a[3] ?? a[4] ?? '');
    out.push({ tag: m[1], attrs, text: unescapeXml((m[4] ?? '').replace(/<[^>]+>/g, '')).trim() });
  }
  return out;
}

export type Opf = BookFacts & { cover_href?: string };

export function parseOpf(xml: string): Opf {
  const meta = /<(?:[\w-]+:)?metadata[\s\S]*?<\/(?:[\w-]+:)?metadata>/i.exec(xml)?.[0] ?? xml;
  const one = (tag: string) => elements(meta, tag).find((e) => e.text)?.text;
  const out: Opf = {};
  out.title = one('title');
  const creators = elements(meta, 'creator');
  // EPUB 3 roles live in <meta refines="#id" property="role">
  const roles = new Map(
    elements(meta, 'meta')
      .filter((m) => m.attrs.property === 'role' && m.attrs.refines)
      .map((m) => [m.attrs.refines.replace(/^#/, ''), m.text]),
  );
  const authors: string[] = [];
  const narrators: string[] = [];
  for (const c of creators) {
    if (!c.text) continue;
    const role = (c.attrs.role ?? roles.get(c.attrs.id ?? '') ?? 'aut').toLowerCase();
    if (role === 'nrt' || role === 'narrator') narrators.push(c.text);
    else if (role === 'aut' || role === 'author') authors.push(c.text);
  }
  if (!authors.length && creators[0]?.text) authors.push(creators[0].text);
  if (authors.length) out.authors = [...new Set(authors)];
  if (narrators.length) out.narrators = [...new Set(narrators)];
  const desc = one('description');
  if (desc) out.description = plainText(desc);
  out.publisher = one('publisher');
  out.language = one('language');
  const date = one('date');
  if (date) {
    out.published = date.slice(0, 10);
    const y = /^(\d{4})/.exec(date)?.[1];
    if (y && y !== '0101') out.year = y;
  }
  for (const id of elements(meta, 'identifier')) {
    const v = id.text.replace(/^urn:isbn:/i, '');
    const scheme = (id.attrs.scheme ?? '').toLowerCase();
    if (scheme === 'isbn' || /^(97[89])?\d{9}[\dx]$/i.test(v.replace(/-/g, ''))) out.isbn ??= v.replace(/-/g, '');
    else if (scheme === 'asin' || scheme === 'mobi-asin' || /^B0[A-Z0-9]{8}$/.test(v)) out.asin ??= v;
  }
  const subjects = elements(meta, 'subject')
    .map((s) => s.text)
    .filter(Boolean);
  if (subjects.length) out.genres = [...new Set(subjects)].slice(0, 12);
  // Calibre series, or EPUB 3 belongs-to-collection
  const metas = elements(meta, 'meta');
  const named = (n: string) => metas.find((m) => m.attrs.name === n)?.attrs.content;
  const series = named('calibre:series') ?? metas.find((m) => m.attrs.property === 'belongs-to-collection')?.text;
  if (series) out.series = series;
  const idx = named('calibre:series_index') ?? metas.find((m) => m.attrs.property === 'group-position')?.text;
  if (idx && Number.isFinite(Number(idx))) out.series_index = Number(idx);
  // cover: EPUB 3 properties="cover-image", else EPUB 2 <meta name="cover" content="id">
  const items = elements(xml, 'item');
  const coverId = named('cover');
  const cover =
    items.find((i) => /(^|\s)cover-image(\s|$)/.test(i.attrs.properties ?? '')) ??
    items.find((i) => coverId && i.attrs.id === coverId && /image/.test(i.attrs['media-type'] ?? ''));
  const guess = items.find((i) => /image/.test(i.attrs['media-type'] ?? '') && /cover/i.test(`${i.attrs.id} ${i.attrs.href}`));
  if (cover?.attrs.href ?? guess?.attrs.href) out.cover_href = (cover ?? guess)!.attrs.href;
  for (const k of Object.keys(out) as (keyof Opf)[]) if (out[k] === undefined || out[k] === '') delete out[k];
  return out;
}

export type EpubInfo = { facts: BookFacts; cover: string | null };

/** The OPF of an EPUB and the zip entry name of its cover. */
export function readEpub(path: string): EpubInfo {
  return withZip(path, (fd, entries) => {
    const byName = new Map(entries.map((e) => [e.name, e]));
    let opfPath = entries.find((e) => e.name.toLowerCase().endsWith('.opf'))?.name;
    const container = byName.get('META-INF/container.xml');
    if (container) {
      const xml = readEntry(fd, container).toString('utf8');
      const full = /full-path\s*=\s*"([^"]+)"/i.exec(xml)?.[1];
      if (full && byName.has(full)) opfPath = full;
    }
    if (!opfPath) return { facts: {}, cover: null };
    const opf = parseOpf(readEntry(fd, byName.get(opfPath)!).toString('utf8'));
    let cover: string | null = null;
    if (opf.cover_href) {
      const name = posix.normalize(posix.join(posix.dirname(opfPath), decodeURIComponent(opf.cover_href)));
      if (byName.has(name)) cover = name;
    }
    const { cover_href: _, ...facts } = opf;
    return { facts, cover };
  });
}

/** A PDF's page count and Info title/author, read from its last bytes (the trailer) and a scan for /Type /Page. */
export function readPdf(path: string): BookFacts {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const read = (at: number, len: number) => {
      const b = Buffer.alloc(Math.max(0, Math.min(len, size - at)));
      readSync(fd, b, 0, b.length, at);
      return b.toString('latin1');
    };
    const out: BookFacts = {};
    // the page tree root says how many pages there are: "/Type /Pages ... /Count N" (the biggest one)
    const head = read(0, 4 * 1024 * 1024);
    const tail = size > 4 * 1024 * 1024 ? read(size - 1024 * 1024, 1024 * 1024) : '';
    let pages = 0;
    for (const chunk of [head, tail]) {
      for (const m of chunk.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g))
        pages = Math.max(pages, Number(m[1] ?? m[2]));
    }
    if (pages) out.pages = pages;
    const info = (key: string) => {
      const m = new RegExp(`/${key}\\s*\\(((?:[^()\\\\]|\\\\.)*)\\)`).exec(tail || head);
      const v = m?.[1].replace(/\\(.)/g, '$1').trim();
      return v && !/^\xfe\xff/.test(v) ? v : undefined;
    };
    const title = info('Title');
    const author = info('Author');
    if (title) out.title = title;
    if (author) out.authors = [author];
    return out;
  } finally {
    closeSync(fd);
  }
}

/** An Audiobookshelf metadata.json (what Chaptarr writes when asked to). */
export function parseAbsJson(text: string): BookFacts {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
  if (!j || typeof j !== 'object') return {};
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const list = (v: unknown) =>
    Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : s((x as { name?: unknown })?.name))).filter((x): x is string => !!x) : undefined;
  const out: BookFacts = {
    title: s(j.title),
    subtitle: s(j.subtitle),
    authors: list(j.authors),
    narrators: list(j.narrators),
    genres: list(j.genres),
    year: s(j.publishedYear) ?? (typeof j.publishedYear === 'number' ? String(j.publishedYear) : undefined),
    published: s(j.publishedDate),
    publisher: s(j.publisher),
    description: s(j.description) ? plainText(s(j.description)!) : undefined,
    language: s(j.language),
    isbn: s(j.isbn),
    asin: s(j.asin),
    adult: j.explicit === true ? true : undefined,
  };
  const series = list(j.series)?.[0];
  if (series) {
    const m = /^(.*?)\s*#\s*([\d.]+)\s*$/.exec(series);
    out.series = m ? m[1] : series;
    if (m) out.series_index = Number(m[2]);
  }
  for (const k of Object.keys(out) as (keyof BookFacts)[]) if (out[k] === undefined || (Array.isArray(out[k]) && !(out[k] as unknown[]).length)) delete out[k];
  return out;
}
