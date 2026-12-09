/**
 * The text of an audiobook (1.16.0), to read along while listening, like the lyrics of a song.
 *
 * An audiobook's files carry no text. It comes from the same book as an EPUB in the library: its
 * chapters are read in reading order (readEpubText) and laid along the audiobook's clock (alignText).
 * Nothing listens to the audio, so where a line is read is an estimate:
 *
 *   1. The audiobook's chapters and the ebook's are matched in order by how long they are (a chapter of
 *      40 minutes belongs to a long chapter of text), helped by their names. Parts only one of the two
 *      has (opening credits, the copyright page) are left out.
 *   2. Inside a matched chapter the lines are spread over its time by their length.
 *
 * So the start of a chapter is right, and a line in the middle of a long chapter can be a few paragraphs
 * off. An audiobook without chapter marks is spread over the whole text. Node built-ins only.
 */
import { posix } from 'node:path';

import { unescapeXml } from './ebook.ts';
import { readEntry, withZip } from './zip.ts';

/** A paragraph or heading of the ebook. */
export type RawLine = { text: string; heading: boolean };
/** A chapter of the ebook (or its front matter), in reading order. */
export type RawSection = { title: string | null; lines: RawLine[] };

/** A line with the time it is read at (seconds on the audiobook's clock, an estimate). */
export type TextLine = { start: number; text: string; heading?: true };
export type TextSection = { title: string | null; start: number; end: number; lines: TextLine[] };

// ---------------------------------------------------------------------- the EPUB's text

/** Named characters old EPUBs use that XML does not know. */
const NAMED: Record<string, string> = {
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  shy: '',
  copy: '©',
  reg: '®',
  trade: '™',
  deg: '°',
  middot: '·',
  bull: '•',
  thinsp: ' ',
  ensp: ' ',
  emsp: ' ',
  zwnj: '',
  zwj: '',
  eacute: 'é',
  egrave: 'è',
  ecirc: 'ê',
  euml: 'ë',
  aacute: 'á',
  agrave: 'à',
  acirc: 'â',
  auml: 'ä',
  aring: 'å',
  ccedil: 'ç',
  iacute: 'í',
  icirc: 'î',
  iuml: 'ï',
  ntilde: 'ñ',
  oacute: 'ó',
  ocirc: 'ô',
  ouml: 'ö',
  uacute: 'ú',
  ucirc: 'û',
  uuml: 'ü',
  szlig: 'ß',
  Eacute: 'É',
  Auml: 'Ä',
  Ouml: 'Ö',
  Uuml: 'Ü',
  aelig: 'æ',
  oelig: 'œ',
  oslash: 'ø',
  frac12: '½',
  times: '×',
};

function unescape(s: string): string {
  return unescapeXml(s.replace(/&([a-zA-Z]+\d*);/g, (m, e: string) => NAMED[e] ?? m));
}

const BLOCK = /^(p|div|h[1-6]|li|blockquote|section|article|tr|dt|dd|pre|figcaption|figure|header|footer|aside|table|ul|ol|hr|body)$/;
const HEADING = /^h[1-6]$/;
/** Whole elements that are never the book's text. */
const SKIP = /<(script|style|svg|nav|head|math)\b[\s\S]*?<\/\1\s*>/gi;

type Block = RawLine & { ids: string[] };

/** The paragraphs and headings of one XHTML document, each with the ids found since the one before. */
export function htmlBlocks(html: string): Block[] {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>|<![^>]*>/g, '')
    .replace(SKIP, ' ');
  const out: Block[] = [];
  let cur = '';
  let heading = false;
  let depth = 0; // inside h1..h6
  let ids: string[] = [];
  const sup: number[] = [];
  const flush = () => {
    const text = cur
      .split('\n')
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
    cur = '';
    if (!text) return;
    out.push({ text, heading, ids });
    ids = [];
    heading = false;
  };
  for (const m of body.matchAll(/<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g)) {
    if (m[4] !== undefined) {
      // the line ends of the file mean nothing: only <br> breaks a line
      const t = unescape(m[4]).replace(/\s+/g, ' ');
      if (t.trim()) {
        if (!cur.trim()) heading = depth > 0;
        cur += t;
      } else if (cur) cur += ' ';
      continue;
    }
    const close = !!m[1];
    const tag = m[2].toLowerCase();
    if (!close) {
      const id = /(?:^|\s)(?:id|name)\s*=\s*("([^"]*)"|'([^']*)')/i.exec(m[3] ?? '');
      if (id) {
        if (BLOCK.test(tag)) flush();
        ids.push(id[2] ?? id[3] ?? '');
      }
    }
    if (tag === 'br') cur += '\n';
    else if (tag === 'td' || tag === 'th') cur += ' ';
    else if (tag === 'sup') {
      // a footnote mark ("1", "[2]", "*") is not read aloud
      if (!close) sup.push(cur.length);
      else if (sup.length) {
        const at = sup.pop()!;
        if (/^\s*[[(]?(\d{1,3}|\*+|[a-z])[\])]?\s*$/i.test(cur.slice(at))) cur = cur.slice(0, at);
      }
    } else if (BLOCK.test(tag)) {
      flush();
      if (HEADING.test(tag)) depth = Math.max(0, depth + (close ? -1 : 1));
    }
  }
  flush();
  return out;
}

type TocEntry = { file: string; frag: string | null; label: string };

function resolve(base: string, href: string): { file: string; frag: string | null } {
  const [path, frag] = href.split('#');
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // a stray % in a file name: used as written
  }
  return { file: path ? posix.normalize(posix.join(posix.dirname(base), decoded)) : base, frag: frag || null };
}

const attr = (tag: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? unescapeXml(m[2] ?? m[3] ?? '') : undefined;
};

const label = (html: string) =>
  unescape(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

/** The ebook's chapters with their text, in reading order: the spine's documents, cut where the contents point. */
export function readEpubText(path: string): RawSection[] {
  return withZip(path, (fd, entries) => {
    const byName = new Map(entries.map((e) => [e.name, e]));
    const read = (name: string) => {
      const e = byName.get(name);
      return e ? readEntry(fd, e).toString('utf8') : null;
    };
    let opfPath = entries.find((e) => e.name.toLowerCase().endsWith('.opf'))?.name;
    const container = read('META-INF/container.xml');
    const full = container ? /full-path\s*=\s*"([^"]+)"/i.exec(container)?.[1] : undefined;
    if (full && byName.has(full)) opfPath = full;
    const opf = opfPath ? read(opfPath) : null;
    if (!opfPath || !opf) return [];

    const items = new Map<string, { file: string; type: string; properties: string }>();
    for (const m of opf.matchAll(/<(?:[\w-]+:)?item\b([^>]*)>/gi)) {
      const id = attr(m[1], 'id');
      const href = attr(m[1], 'href');
      if (!id || !href) continue;
      items.set(id, { file: resolve(opfPath, href).file, type: attr(m[1], 'media-type') ?? '', properties: attr(m[1], 'properties') ?? '' });
    }
    const spineTag = /<(?:[\w-]+:)?spine\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?spine>/i.exec(opf);
    const spine: string[] = [];
    for (const m of (spineTag?.[2] ?? '').matchAll(/<(?:[\w-]+:)?itemref\b([^>]*)>/gi)) {
      const it = items.get(attr(m[1], 'idref') ?? '');
      if (it && attr(m[1], 'linear') !== 'no' && /html/i.test(it.type)) spine.push(it.file);
    }

    // the contents: EPUB 3's nav document, else EPUB 2's NCX
    const toc: TocEntry[] = [];
    const nav = [...items.values()].find((i) => /(^|\s)nav(\s|$)/.test(i.properties));
    const navDoc = nav ? read(nav.file) : null;
    if (nav && navDoc) {
      const navs = [...navDoc.matchAll(/<nav\b([^>]*)>([\s\S]*?)<\/nav>/gi)];
      const main = navs.find((n) => /toc/i.test(attr(n[1], 'epub:type') ?? attr(n[1], 'role') ?? '')) ?? navs[0];
      for (const a of (main?.[2] ?? '').matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
        const href = attr(a[1], 'href');
        if (href) toc.push({ ...resolve(nav.file, href), label: label(a[2]) });
      }
    }
    if (!toc.length) {
      const ncx = [...items.values()].find((i) => /ncx/i.test(i.type)) ?? items.get(attr(spineTag?.[1] ?? '', 'toc') ?? '');
      const ncxDoc = ncx ? read(ncx.file) : null;
      if (ncx && ncxDoc) {
        for (const p of ncxDoc.matchAll(/<navLabel>\s*<text>([\s\S]*?)<\/text>\s*<\/navLabel>\s*<content\b([^>]*)>/gi)) {
          const src = attr(p[2], 'src');
          if (src) toc.push({ ...resolve(ncx.file, src), label: label(p[1]) });
        }
      }
    }
    const tocByFile = new Map<string, TocEntry[]>();
    for (const t of toc) tocByFile.set(t.file, [...(tocByFile.get(t.file) ?? []), t]);

    const sections: RawSection[] = [];
    const begin = (title: string | null) => sections.push({ title: title ? title.slice(0, 160) : null, lines: [] });
    for (const file of spine) {
      const doc = read(file);
      if (!doc) continue;
      const blocks = htmlBlocks(doc);
      if (!blocks.length) continue;
      const marks = tocByFile.get(file) ?? [];
      // where the contents' entries point into this document: block index -> title
      const starts = new Map<number, string>();
      for (const t of marks) {
        const at = t.frag ? blocks.findIndex((b) => b.ids.includes(t.frag!)) : 0;
        if (!starts.has(Math.max(0, at))) starts.set(Math.max(0, at), t.label);
      }
      blocks.forEach((b, i) => {
        const title = starts.get(i);
        if (title !== undefined) begin(title || (b.heading ? b.text : null));
        else if (i === 0 && (!toc.length || b.heading || !sections.length)) begin(b.heading ? b.text.replace(/\n/g, ' ') : null);
        // else: a document the contents don't name that starts mid-text is the chapter before going on
        sections[sections.length - 1].lines.push({ text: b.text, heading: b.heading });
      });
    }
    return sections.filter((s) => s.lines.length);
  });
}

// ---------------------------------------------------------------------- laying the text along the clock

/** Pages nobody reads aloud. */
const MATTER_TITLE =
  /^(copyright|contents|table of contents|title page|cover|also by\b|books by\b|other books\b|about the (author|publisher)|praise for\b|imprint|colophon|newsletter|impressum|inhalt(sverzeichnis)?|landmarks|(an? )?(excerpt|sneak peek|preview|teaser)\b|the (full )?project gutenberg)/i;
const MATTER_TEXT = /all rights reserved|\bisbn\b|copyright ©|©\s*(19|20)\d\d|alle rechte vorbehalten|tous droits réservés/i;

/** How long a line takes, in characters: its length, and a breath after it (longer after a heading). */
const lineWeight = (l: RawLine) => (l.heading ? l.text.length * 1.5 + 30 : l.text.length + 8);

function isMatter(s: RawSection): boolean {
  if (s.title && MATTER_TITLE.test(s.title.trim())) return true;
  const chars = s.lines.reduce((a, l) => a + l.text.length, 0);
  return chars < 4000 && MATTER_TEXT.test(s.lines.map((l) => l.text).join('\n'));
}

const WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };

function roman(s: string): number | null {
  if (!/^(c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/.test(s) || !s) return null;
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN[s[i]];
    n += v < (ROMAN[s[i + 1]] ?? 0) ? -v : v;
  }
  return n;
}

const CHAPTER_WORD = /^(chapter|kapitel|chapitre|capitulo|capítulo|part|teil|book|ch)$/;

/** The chapter number a title says ("Chapter 12", "12. The Gate", "Chapter Twenty-Three", "CHAPTER IV.", "Kapitel 3"), or null. */
export function chapterNumber(title: string): number | null {
  const words = plain(title).split(' ');
  const named = CHAPTER_WORD.test(words[0] ?? '');
  const w = named ? words.slice(1) : words;
  if (!w.length) return null;
  if (/^\d{1,4}$/.test(w[0])) return Number(w[0]);
  const a = WORDS[w[0]];
  if (a !== undefined) {
    const b = a >= 20 ? WORDS[w[1]] : undefined;
    return b !== undefined && b < 10 ? a + b : a;
  }
  // "IV" counts after the word Chapter, or before a full stop ("IV. The Rabbit"): "I Am Legend" has no number
  if (named || /^\s*[ivxlc]+\s*[.:]/i.test(title)) return roman(w[0]);
  return null;
}

/** The name of a chapter without its number ("Chapter 3: The Gate" -> "the gate"). */
function chapterName(title: string): string {
  const words = plain(title).split(' ');
  if (CHAPTER_WORD.test(words[0] ?? '')) words.shift();
  if (chapterNumber(title) !== null) {
    const first = WORDS[words[0]];
    words.shift();
    if (first !== undefined && first >= 20 && WORDS[words[0]] !== undefined && WORDS[words[0]] < 10) words.shift();
  }
  return words.join(' ');
}

function sameTitle(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  if (plain(a) === plain(b)) return true;
  const na = chapterNumber(a);
  const nb = chapterNumber(b);
  const [x, y] = [chapterName(a), chapterName(b)];
  // two numbers must agree, and two names too; a number alone on one side is enough with the same number
  if (na !== null && nb !== null) return na === nb && (!x || !y || x === y);
  return x.length >= 4 && x === y;
}

/** Audiobook chapters that are not the book's text. */
const CREDITS = /\b(credits|intro(duction)? music|outro|preview|sample|audible|bonus)\b/i;

export type AudioPart = { title: string | null; start: number };

type Step = { kind: 'match'; a0: number; a1: number; s0: number; s1: number } | { kind: 'audio'; a: number } | { kind: 'text'; s: number };

/**
 * How far the length of a matched pair may be off before it counts against the match: a share of its
 * length (readers speed up and slow down), and at least some seconds (the music before a chapter).
 */
const SLACK = 0.12;
const SLACK_SECONDS = 15;
const slack = (dur: number) => Math.max(SLACK * dur, SLACK_SECONDS);
/** What joining one more chapter into a match costs (minutes): two chapters that fit one to one stay apart. */
const JOIN = 0.75;
const NAME_BONUS = 1;

/**
 * Matches the audiobook's parts with the text's sections, both in order (a shortest path, like a diff):
 * a step matches some parts with some sections whose lengths agree, or leaves one of them out.
 * `rate` is how much text is read per second.
 */
function match(parts: { title: string | null; dur: number }[], secs: { title: string | null; weight: number; early: boolean }[], rate: number): Step[] {
  const n = parts.length;
  const m = secs.length;
  const T = [0];
  for (const p of parts) T.push(T[T.length - 1] + p.dur);
  const W = [0];
  for (const s of secs) W.push(W[W.length - 1] + s.weight);
  // many parts with one section and the other way round are always tried; bigger groups up to SPAN by SPAN
  const SPAN = 6;
  const long = n * m * (n + m) > 4e7 ? 40 : Infinity;
  const cost: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity));
  const from: (Step | null)[][] = Array.from({ length: n + 1 }, () => new Array<Step | null>(m + 1).fill(null));
  cost[0][0] = 0;
  // Leaving something out costs its length in minutes. Before the first match and after the last it costs
  // little whatever its length: the pages before chapter one, a sample of the next book, the end credits.
  const EDGE = 0.3;
  const credits = parts.map((p) => !!p.title && CREDITS.test(p.title));
  const leaveAudio = (i: number, j: number) => {
    const c = (parts[i].dur / 60) * (credits[i] ? 0.4 : 1) + 0.05;
    return j === 0 || j === m ? Math.min(c, EDGE) : c;
  };
  const leaveText = (i: number, j: number) => {
    const c = (secs[j].weight / rate / 60) * (secs[j].early ? 0.3 : 1) + 0.05;
    return i === 0 || i === n ? Math.min(c, EDGE) : c;
  };
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      const here = cost[i][j];
      if (here === Infinity) continue;
      if (i < n && here + leaveAudio(i, j) < cost[i + 1][j]) {
        cost[i + 1][j] = here + leaveAudio(i, j);
        from[i + 1][j] = { kind: 'audio', a: i };
      }
      if (j < m && here + leaveText(i, j) < cost[i][j + 1]) {
        cost[i][j + 1] = here + leaveText(i, j);
        from[i][j + 1] = { kind: 'text', s: j };
      }
      for (let a = 1; i + a <= n; a++) {
        // credits are never the book's text
        if (a > long || credits[i + a - 1]) break;
        const dur = T[i + a] - T[i];
        const maxB = a === 1 ? Math.min(m - j, long) : a <= SPAN ? Math.min(m - j, SPAN) : 1;
        for (let b = 1; b <= maxB; b++) {
          const est = (W[j + b] - W[j]) / rate;
          let c = Math.max(0, Math.abs(est - dur) - slack(dur)) / 60 + JOIN * (a - 1 + (b - 1));
          if (a === 1 && b === 1 && sameTitle(parts[i].title, secs[j].title)) c -= NAME_BONUS;
          if (here + c < cost[i + a][j + b]) {
            cost[i + a][j + b] = here + c;
            from[i + a][j + b] = { kind: 'match', a0: i, a1: i + a, s0: j, s1: j + b };
          }
          // more text than this time holds only gets worse with more sections
          if (est > dur * 1.6 && b > 1) break;
        }
      }
    }
  }
  const steps: Step[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const s = from[i][j];
    if (!s) break;
    steps.push(s);
    if (s.kind === 'audio') i--;
    else if (s.kind === 'text') j--;
    else {
      i = s.a0;
      j = s.s0;
    }
  }
  return steps.reverse();
}

/** A section longer than this is cut into parts, so the apps never draw a whole book at once. */
const MAX_LINES = 240;

/**
 * Lays the ebook's sections along the audiobook's clock. `parts` are the audiobook's chapters (none or one:
 * the text is spread over the whole length). Sections nobody reads aloud are left out; stretches of audio
 * without text (credits) stay empty.
 */
export function alignText(parts: AudioPart[], duration: number, sections: RawSection[]): TextSection[] {
  if (!(duration > 0)) return [];
  const firstNamed = sections.findIndex((s) => s.title);
  const secs = sections
    .map((s, i) => ({ s, title: s.title, weight: s.lines.reduce((a, l) => a + lineWeight(l), 0), early: !s.title && (firstNamed < 0 || i < firstNamed) }))
    .filter((x) => x.weight > 0 && !isMatter(x.s));
  if (!secs.length) return [];
  const audio = (parts.length >= 2 ? parts : [{ title: null, start: 0 }])
    .map((p, i, all) => ({ title: p.title, start: p.start, dur: Math.max(0, (all[i + 1]?.start ?? duration) - p.start) }))
    .filter((p) => p.dur > 0);
  if (!audio.length) return [];

  const whole = secs.reduce((a, x) => a + x.weight, 0);
  let rate = whole / duration;
  let steps: Step[] = [];
  /** Time in matches that look like real chapters: one part or one section, and lengths that agree. */
  let sure = 0;
  // an audiobook in one piece has nothing to match by: it goes straight to the spread below
  for (let round = 0; round < 3 && audio.length > 1; round++) {
    steps = match(audio, secs, rate);
    let w = 0;
    let t = 0;
    sure = 0;
    for (const s of steps) {
      if (s.kind !== 'match') continue;
      let bw = 0;
      let bt = 0;
      for (let j = s.s0; j < s.s1; j++) bw += secs[j].weight;
      for (let i = s.a0; i < s.a1; i++) bt += audio[i].dur;
      w += bw;
      t += bt;
      if ((s.a1 - s.a0 === 1 || s.s1 - s.s0 === 1) && Math.abs(bw / rate - bt) <= slack(bt)) sure += bt;
    }
    if (!(w > 0 && t > 0)) break;
    const next = w / t;
    if (Math.abs(next - rate) / rate < 0.01) break;
    rate = next;
  }
  // the chapters don't line up (another edition, files cut anywhere): the text spread over the whole length
  if (sure < duration * 0.6) steps = [{ kind: 'match', a0: 0, a1: audio.length, s0: 0, s1: secs.length }];

  const out: TextSection[] = [];
  for (const s of steps) {
    if (s.kind !== 'match') continue;
    const t0 = audio[s.a0].start;
    const t1 = audio[s.a1 - 1].start + audio[s.a1 - 1].dur;
    let total = 0;
    for (let j = s.s0; j < s.s1; j++) total += secs[j].weight;
    let done = 0;
    const at = () => Math.round((t0 + ((t1 - t0) * done) / total) * 10) / 10;
    for (let j = s.s0; j < s.s1; j++) {
      const lines: TextLine[] = [];
      const start = at();
      for (const l of secs[j].s.lines) {
        lines.push(l.heading ? { start: at(), text: l.text, heading: true } : { start: at(), text: l.text });
        done += lineWeight(l);
      }
      const end = at();
      for (let k = 0; k < lines.length; k += MAX_LINES) {
        const chunk = lines.slice(k, k + MAX_LINES);
        out.push({ title: k === 0 ? secs[j].title : null, start: k === 0 ? start : chunk[0].start, end: lines[k + MAX_LINES]?.start ?? end, lines: chunk });
      }
    }
  }
  return out;
}
