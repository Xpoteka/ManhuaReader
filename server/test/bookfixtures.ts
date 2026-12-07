/**
 * A small book library for the tests, laid out the way Chaptarr does it (<Author>/<Title>[ - Narrator]/):
 * EPUBs with a package and a cover, a PDF, an M4B with tags, chapters and a cover, and an audiobook
 * split over MP3 files with ID3 tags. The MP3s are real (silent) audio a browser can play.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { png, zip } from './fixtures.ts';

// ---------------------------------------------------------------------- EPUB

export function epub(o: {
  title: string;
  author: string;
  description?: string;
  series?: string;
  index?: number;
  subjects?: string[];
  chapters?: number;
  cover?: boolean;
  date?: string;
}): Buffer {
  const n = o.chapters ?? 3;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const chapters = Array.from({ length: n }, (_, i) => ({
    name: `OEBPS/ch${i + 1}.xhtml`,
    data: `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter ${i + 1}</title></head>
<body><h1>Chapter ${i + 1}</h1>${Array.from({ length: 30 }, (_, p) => `<p>Paragraph ${p + 1} of chapter ${i + 1} of ${esc(o.title)}. Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.</p>`).join('\n')}</body></html>`,
    deflate: true,
  }));
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:identifier id="uid">urn:isbn:9780000000001</dc:identifier>
    <dc:title>${esc(o.title)}</dc:title>
    <dc:creator id="a1">${esc(o.author)}</dc:creator>
    <meta refines="#a1" property="role" scheme="marc:relators">aut</meta>
    <dc:language>en</dc:language>
    ${o.date ? `<dc:date>${o.date}</dc:date>` : ''}
    ${o.description ? `<dc:description>&lt;p&gt;${esc(o.description)}&lt;/p&gt;</dc:description>` : ''}
    ${(o.subjects ?? []).map((s) => `<dc:subject>${esc(s)}</dc:subject>`).join('')}
    ${o.series ? `<meta name="calibre:series" content="${esc(o.series)}"/><meta name="calibre:series_index" content="${o.index ?? 1}"/>` : ''}
    ${o.cover !== false ? '<meta name="cover" content="cover-img"/>' : ''}
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    ${o.cover !== false ? '<item id="cover-img" href="images/cover.png" media-type="image/png"/>' : ''}
    ${chapters.map((_, i) => `<item id="c${i + 1}" href="ch${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('\n    ')}
  </manifest>
  <spine>${chapters.map((_, i) => `<itemref idref="c${i + 1}"/>`).join('')}</spine>
</package>`;
  const nav = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head>
<body><nav epub:type="toc"><ol>${chapters.map((_, i) => `<li><a href="ch${i + 1}.xhtml">Chapter ${i + 1}</a></li>`).join('')}</ol></nav></body></html>`;
  return zip([
    { name: 'mimetype', data: 'application/epub+zip' },
    {
      name: 'META-INF/container.xml',
      data: `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    },
    { name: 'OEBPS/content.opf', data: opf, deflate: true },
    { name: 'OEBPS/nav.xhtml', data: nav, deflate: true },
    ...(o.cover !== false ? [{ name: 'OEBPS/images/cover.png', data: png(60, 90, `cover ${o.title}`, 120) }] : []),
    ...chapters,
  ]);
}

// ---------------------------------------------------------------------- PDF

/** A real PDF with `pages` pages of text (offsets right, so any reader opens it). */
export function pdf(pages: number, title = 'A PDF Book'): Buffer {
  const objs: string[] = [];
  const kids = Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ');
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  for (let i = 0; i < pages; i++) {
    const text = `BT /F1 24 Tf 72 720 Td (Page ${i + 1} of ${title}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    objs.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  const info = objs.length + 1;
  objs.push(`<< /Title (${title}) /Author (Pat Doc) >>`);
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// ---------------------------------------------------------------------- MP3

function id3Frame(id: string, text: string): Buffer {
  const body = Buffer.concat([Buffer.from([3]), Buffer.from(text, 'utf8')]);
  const h = Buffer.alloc(10);
  h.write(id, 0, 'latin1');
  h.writeUInt32BE(body.length, 4);
  return Buffer.concat([h, body]);
}

function syncsafe(n: number): Buffer {
  return Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
}

/**
 * A silent MP3 of about `seconds` (MPEG-1 layer III, 128 kb/s, 44.1 kHz; zeroed frames decode as silence),
 * with an Info frame giving the frame count and ID3v2.3 tags.
 */
export function mp3(seconds: number, tags: Record<string, string> = {}): Buffer {
  const frameLen = 417; // 144 * 128000 / 44100
  const frames = Math.max(1, Math.round((seconds * 44100) / 1152));
  const frame = () => {
    const f = Buffer.alloc(frameLen);
    f[0] = 0xff;
    f[1] = 0xfb;
    f[2] = 0x90;
    f[3] = 0x64;
    return f;
  };
  const info = frame();
  info.write('Info', 4 + 32, 'latin1');
  info.writeUInt32BE(1, 4 + 32 + 4); // frames field present
  info.writeUInt32BE(frames, 4 + 32 + 8);
  const map: Record<string, string> = { title: 'TIT2', artist: 'TPE1', album: 'TALB', track: 'TRCK', composer: 'TCOM', year: 'TYER', genre: 'TCON' };
  const body = Buffer.concat(Object.entries(tags).map(([k, v]) => id3Frame(map[k] ?? k, v)));
  const head = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([3, 0, 0]), syncsafe(body.length)]);
  return Buffer.concat([head, body, info, ...Array.from({ length: frames }, frame)]);
}

// ---------------------------------------------------------------------- M4B

function box(type: string, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(8 + body.length);
  h.write(type, 4, 'latin1');
  return Buffer.concat([h, body]);
}

function fullBox(type: string, version: number, ...parts: Buffer[]): Buffer {
  return box(type, Buffer.from([version, 0, 0, 0]), ...parts);
}

function ilstText(type: string, text: string): Buffer {
  const d = Buffer.alloc(8);
  d.writeUInt32BE(1); // UTF-8
  return box(type, box('data', d, Buffer.from(text, 'utf8')));
}

/** An M4B with no audio but the boxes the scanner reads: length, tags, Nero chapters and a cover. */
export function m4b(o: {
  seconds: number;
  title: string;
  author: string;
  narrator?: string;
  chapters: { title: string; start: number }[];
  cover?: Buffer;
}): Buffer {
  const mvhd = Buffer.alloc(96);
  mvhd.writeUInt32BE(1000, 12); // timescale (after version, creation and modification times)
  mvhd.writeUInt32BE(Math.round(o.seconds * 1000), 16);
  const chpl = Buffer.concat([
    Buffer.from([0, 0, 0, 0]),
    Buffer.from([o.chapters.length]),
    ...o.chapters.map((c) => {
      const t = Buffer.from(c.title, 'utf8');
      const b = Buffer.alloc(9);
      b.writeBigUInt64BE(BigInt(Math.round(c.start * 10_000_000)));
      b[8] = t.length;
      return Buffer.concat([b, t]);
    }),
  ]);
  const coverData = o.cover
    ? (() => {
        const d = Buffer.alloc(8);
        d.writeUInt32BE(14); // PNG
        return box('covr', box('data', d, o.cover));
      })()
    : Buffer.alloc(0);
  const ilst = box(
    'ilst',
    ilstText('©nam', `${o.title} (Unabridged)`),
    ilstText('©alb', o.title),
    ilstText('©ART', o.author),
    ...(o.narrator ? [ilstText('©wrt', o.narrator)] : []),
    ilstText('©gen', 'Fantasy'),
    coverData,
  );
  const hdlr = fullBox('hdlr', 0, Buffer.alloc(4), Buffer.from('mdirappl', 'latin1'), Buffer.alloc(9));
  const moov = box('moov', box('mvhd', mvhd), box('udta', fullBox('meta', 0, hdlr, ilst), box('chpl', chpl)));
  const ftyp = box('ftyp', Buffer.from('M4B \0\0\0\0M4B isom', 'latin1'));
  return Buffer.concat([ftyp, box('mdat', Buffer.alloc(64)), moov]);
}

// ---------------------------------------------------------------------- the library

/** Chaptarr's layout: /books/<Author>/<Title>/<release file>, /audiobooks/<Author>/<Title - Narrator>/… */
export function makeBookLibrary(into?: string): string {
  const root = into ?? mkdtempSync(join(tmpdir(), 'mr-books-'));
  const put = (rel: string, data: Buffer | string) => {
    const p = join(root, rel);
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, data);
  };
  // ebooks
  put(
    'Matt Dinniman/A Parade of Horribles/1a2p05201.epub',
    epub({
      title: 'A Parade of Horribles',
      author: 'Matt Dinniman',
      description: 'Carl and Donut go on.',
      series: 'Dungeon Crawler Carl',
      index: 8,
      subjects: ['Fantasy', 'LitRPG'],
      chapters: 5,
      date: '2026-02-17',
    }),
  );
  put(
    "Matt Dinniman/The Dungeon Anarchist's Cookbook/Matt Dinniman - [Dungeon Crawler Carl 03] - The Dungeon Anarchist's Cookbook (retail).epub",
    epub({ title: "The Dungeon Anarchist's Cookbook", author: 'Matt Dinniman', series: 'Dungeon Crawler Carl', index: 3, cover: false }),
  );
  put(
    "Matt Dinniman/The Dungeon Anarchist's Cookbook/Matt Dinniman - [Dungeon Crawler Carl 03] - The Dungeon Anarchist's Cookbook (retail).mobi",
    Buffer.alloc(2048, 1),
  );
  put('Pat Doc/Manual (2020)/manual.pdf', pdf(4, 'The Manual'));
  put('Velvet Author/Night Pages/night.epub', epub({ title: 'Night Pages', author: 'Velvet Author', subjects: ['Romance', 'Erotica'], chapters: 2 }));
  // audiobooks
  put(
    'Matt Dinniman/A Parade of Horribles - Jeff Hays/Matt.Dinniman.Dungeon.Crawler.Carl.08.A.Parade.of.Horribles.2026.WEB.AAC.AUDiOBOOK-TSiNT.m4b',
    m4b({
      seconds: 3600 * 20 + 125,
      title: 'A Parade of Horribles',
      author: 'Matt Dinniman',
      narrator: 'Jeff Hays',
      chapters: [
        { title: 'Opening Credits', start: 0 },
        { title: 'Chapter 1', start: 30 },
        { title: 'Chapter 2', start: 2400.5 },
      ],
      cover: png(40, 40, 'audio cover', 200),
    }),
  );
  for (let i = 1; i <= 3; i++) {
    put(
      `Matt Dinniman/Carl's Doomsday Scenario - Stefan Kaminski/Carl's Doomsday Scenario [B0H2LXPW35] - 0${i} - Kapitel ${i}.mp3`,
      mp3(4 + i, { title: `Kapitel ${i}`, album: "Carl's Doomsday Scenario", artist: 'Matt Dinniman', composer: 'Stefan Kaminski', track: String(i) }),
    );
  }
  // disc folders belong to the book above them
  put('Some Author/Two Discs/CD 1/01.mp3', mp3(3, { album: 'Two Discs', title: 'One', track: '1' }));
  put('Some Author/Two Discs/CD 2/01.mp3', mp3(3, { album: 'Two Discs', title: 'Two', track: '1' }));
  put('Some Author/Two Discs/cover.png', png(30, 30, 'two discs cover', 50));
  // NAS litter is never a book
  put('@eaDir/thumb.mp3', mp3(1));
  return root;
}
