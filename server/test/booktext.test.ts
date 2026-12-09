/** 1.16.0: an audiobook's text to read along, from the same book's EPUB, laid along the audiobook's clock. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';

import { alignText, chapterNumber, htmlBlocks, type RawSection, readEpubText } from '../booktext.ts';
import { epub, m4b, mp3 } from './bookfixtures.ts';
import { zip } from './fixtures.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

let r: Reader | null = null;
afterEach(async () => {
  await r?.close();
  r = null;
});

const CONTAINER = `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;

/** An EPUB from documents: [file name, body], with the contents given as [href, label]. */
function book(docs: [string, string][], toc: [string, string][], ncx = false): string {
  const manifest = docs.map(([name], i) => `<item id="d${i}" href="${name}" media-type="application/xhtml+xml"/>`).join('');
  const spine = docs.map((_, i) => `<itemref idref="d${i}"/>`).join('');
  const opf = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>T</dc:title></metadata>
<manifest>${ncx ? '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>' : '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'}${manifest}</manifest>
<spine${ncx ? ' toc="ncx"' : ''}>${spine}</spine></package>`;
  const nav = ncx
    ? `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>${toc
        .map(([href, label], i) => `<navPoint id="n${i}"><navLabel><text>${label}</text></navLabel><content src="${href}"/></navPoint>`)
        .join('')}</navMap></ncx>`
    : `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${toc
        .map(([href, label]) => `<li><a href="${href}">${label}</a></li>`)
        .join('')}</ol></nav></body></html>`;
  const dir = mkdtempSync(join(tmpdir(), 'mr-text-'));
  const path = join(dir, 'book.epub');
  writeFileSync(
    path,
    zip([
      { name: 'mimetype', data: 'application/epub+zip' },
      { name: 'META-INF/container.xml', data: CONTAINER },
      { name: 'OPS/book.opf', data: opf, deflate: true },
      { name: ncx ? 'OPS/toc.ncx' : 'OPS/nav.xhtml', data: nav, deflate: true },
      ...docs.map(([name, body]) => ({
        name: `OPS/${name}`,
        data: `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title><style>p { margin: 0 }</style></head><body>${body}</body></html>`,
        deflate: true,
      })),
    ]),
  );
  return path;
}

/** A section of `chars` characters in paragraphs of 400. */
function section(title: string | null, chars: number): RawSection {
  const lines = Array.from({ length: Math.max(1, Math.round(chars / 400)) }, (_, i) => ({ text: `${title ?? 'x'} ${i} `.padEnd(400, 'a'), heading: false }));
  return { title, lines };
}

/** The chapters of an audiobook from their lengths in seconds. */
function parts(lengths: number[], title: (i: number) => string | null = () => null) {
  let t = 0;
  const out = lengths.map((d, i) => {
    const p = { title: title(i), start: t };
    t += d;
    return p;
  });
  return { parts: out, duration: t };
}

describe('the text of an EPUB', () => {
  test('paragraphs and headings, without what is not read aloud', () => {
    const blocks = htmlBlocks(`<?xml version="1.0"?><!DOCTYPE html><html><head><title>No</title><style>p{}</style></head><body>
      <h1 id="c1">Chapter&nbsp;One</h1>
      <p>It was a dark
         and stormy night&mdash;or so<sup><a href="#n1">1</a></sup> they said.</p>
      <!-- a comment -->
      <div><p>&ldquo;Really?&rdquo; she asked.<br/>Nobody answered.</p></div>
      <nav><a href="x">Skip me</a></nav><script>var no = 1;</script>
      <p>   </p><p>Caf&#233; &amp; bar</p></body></html>`);
    assert.deepEqual(
      blocks.map((b) => [b.text, b.heading]),
      [
        ['Chapter One', true],
        ['It was a dark and stormy night—or so they said.', false],
        ['“Really?” she asked.\nNobody answered.', false],
        ['Café & bar', false],
      ],
    );
    assert.deepEqual(blocks[0].ids, ['c1']);
  });

  test('chapters follow the contents: a document each, one cut in two, a document that goes on', () => {
    const path = book(
      [
        ['title.xhtml', '<p>The Book</p><p>by Somebody</p>'],
        ['c1.xhtml', '<h2>Chapter 1</h2><p>One, first.</p><p>One, second.</p>'],
        ['c1b.xhtml', '<p>One, third (the file was split).</p>'],
        ['c23.xhtml', '<h2 id="two">Chapter 2</h2><p>Two.</p><h2 id="three">Chapter 3</h2><p>Three.</p>'],
        ['pic.xhtml', '<div><img src="a.png" alt=""/></div>'],
      ],
      [
        ['c1.xhtml', 'Chapter 1: The Start'],
        ['c23.xhtml#two', 'Chapter 2'],
        ['c23.xhtml#three', 'Chapter 3'],
      ],
    );
    const secs = readEpubText(path);
    assert.deepEqual(
      secs.map((s) => [s.title, s.lines.map((l) => l.text)]),
      [
        [null, ['The Book', 'by Somebody']],
        ['Chapter 1: The Start', ['Chapter 1', 'One, first.', 'One, second.', 'One, third (the file was split).']],
        ['Chapter 2', ['Chapter 2', 'Two.']],
        ['Chapter 3', ['Chapter 3', 'Three.']],
      ],
    );
  });

  test('an EPUB 2 with an NCX, and one without contents', () => {
    const docs: [string, string][] = [
      ['a.html', '<h1>Erstes Kapitel</h1><p>Eins.</p>'],
      ['b.html', '<p>Zwei, ohne Titel.</p>'],
    ];
    const withNcx = readEpubText(book(docs, [['a.html', 'Kapitel 1']], true));
    assert.deepEqual(
      withNcx.map((s) => [s.title, s.lines.length]),
      [['Kapitel 1', 3]],
    );
    // no contents at all: every document is a chapter, named by its heading
    const bare = readEpubText(book(docs, []));
    assert.deepEqual(
      bare.map((s) => s.title),
      ['Erstes Kapitel', null],
    );
  });

  test('chapter numbers in titles', () => {
    assert.equal(chapterNumber('Chapter 12'), 12);
    assert.equal(chapterNumber('12. The Gate'), 12);
    assert.equal(chapterNumber('Chapter Twenty-Three'), 23);
    assert.equal(chapterNumber('CHAPTER IV. The Rabbit Sends in a Little Bill'), 4);
    assert.equal(chapterNumber('Kapitel 3'), 3);
    assert.equal(chapterNumber('I Am Legend'), null);
    assert.equal(chapterNumber('Prologue'), null);
  });
});

describe('the text along the clock', () => {
  // 15 characters a second, as a narrator reads
  const chapters = [12000, 9000, 15000, 6000, 18000];
  const lengths = chapters.map((c) => c / 15);

  test('chapters are matched by their lengths: each starts where its audio does', () => {
    const { parts: p, duration } = parts(lengths);
    const out = alignText(
      p,
      duration,
      chapters.map((c, i) => section(`Chapter ${i + 1}`, c)),
    );
    assert.deepEqual(
      out.map((s) => [s.title, s.start]),
      p.map((x, i) => [`Chapter ${i + 1}`, x.start]),
    );
    assert.equal(out[4].end, duration);
    // inside a chapter the lines are spread by their length, in order
    const starts = out[0].lines.map((l) => l.start);
    assert.deepEqual(
      starts,
      [...starts].sort((a, b) => a - b),
    );
    assert.ok(Math.abs(starts[15] - lengths[0] / 2) < 30, `the middle line is read mid-chapter (${starts[15]})`);
  });

  test('what only one of them has is left out: credits, the copyright page, a sample of the next book', () => {
    const { parts: p, duration } = parts([40, ...lengths, 90], (i) => (i === 0 ? 'Opening Credits' : i === 6 ? 'End Credits' : `Chapter ${i}`));
    const copyright: RawSection = { title: null, lines: [{ text: 'Copyright © 2024 Somebody. All rights reserved. ISBN 978-0-00-000000-1', heading: false }] };
    const out = alignText(p, duration, [
      copyright,
      section('Contents', 600),
      ...chapters.map((c, i) => section(`Chapter ${i + 1}`, c)),
      section('Excerpt from The Next Book', 14000),
    ]);
    assert.deepEqual(
      out.map((s) => [s.title, s.start]),
      [1, 2, 3, 4, 5].map((n) => [`Chapter ${n}`, p[n].start]),
    );
    assert.equal(out[4].end, p[6].start, 'nothing is laid over the end credits');
  });

  test('lengths decide, not numbers: the audiobook counts its prologue as chapter 1', () => {
    const { parts: p, duration } = parts([300, ...lengths], (i) => `Chapter ${i + 1}`);
    const out = alignText(p, duration, [section('Prologue', 4500), ...chapters.map((c, i) => section(`Chapter ${i + 1}`, c))]);
    assert.deepEqual(
      out.map((s) => [s.title, s.start]),
      [['Prologue', 0], ...chapters.map((_, i) => [`Chapter ${i + 1}`, p[i + 1].start])],
    );
  });

  test('a chapter split over two files, and two chapters in one', () => {
    const { parts: p, duration } = parts([400, 400, 600, 1000]);
    const out = alignText(p, duration, [section('One', 12000), section('Two', 9000), section('Three', 6000), section('Four', 9000)]);
    assert.deepEqual(
      out.map((s) => [s.title, s.start]),
      [
        ['One', 0],
        ['Two', 800],
        ['Three', 1400],
        ['Four', out[3].start],
      ],
    );
    // the two chapters in one file share its time by their lengths
    assert.ok(Math.abs(out[3].start - 1800) < 15, String(out[3].start));
    assert.equal(out[3].end, 2400);
  });

  test('no chapters, or files cut anywhere: the text is spread over the whole length', () => {
    const secs = chapters.map((c, i) => section(`Chapter ${i + 1}`, c));
    const total = lengths.reduce((a, b) => a + b, 0);
    for (const p of [[], parts(Array.from({ length: 8 }, () => total / 8)).parts]) {
      const out = alignText(p, total, secs);
      assert.equal(out.length, 5);
      assert.equal(out[0].start, 0);
      assert.equal(out[4].end, total);
      // still close to where the chapters are, since the reader keeps a pace
      out.forEach((s, i) => assert.ok(Math.abs(s.start - parts(lengths).parts[i].start) < 30, `${s.title} at ${s.start}`));
    }
  });

  test('a very long chapter is cut into parts; no length, no text', () => {
    const long: RawSection = { title: 'All of it', lines: Array.from({ length: 700 }, (_, i) => ({ text: `Line ${i}`, heading: false })) };
    const out = alignText([], 7000, [long]);
    assert.deepEqual(
      out.map((s) => [s.title, s.lines.length]),
      [
        ['All of it', 240],
        [null, 240],
        [null, 220],
      ],
    );
    assert.equal(out[0].end, out[1].start);
    assert.equal(out[2].end, 7000);
    assert.deepEqual(alignText([], 0, [long]), []);
  });
});

describe('the text of an audiobook', () => {
  function library(): string {
    const root = mkdtempSync(join(tmpdir(), 'mr-textlib-'));
    const put = (rel: string, data: Buffer) => {
      mkdirSync(join(root, rel, '..'), { recursive: true });
      writeFileSync(join(root, rel), data);
    };
    put(
      'Ann Author/The Long Road/road.epub',
      epub({ title: 'The Long Road: The Wayfarer Saga, Book 2', author: 'Ann Author', series: 'The Wayfarer Saga', index: 2, chapters: 3 }),
    );
    for (let i = 1; i <= 3; i++)
      put(
        `Ann Author/The Long Road - Ned Narrator/0${i}.mp3`,
        mp3(200 + i, { title: `Chapter ${i}`, album: 'The Long Road (Unabridged)', artist: 'Ann Author', track: String(i) }),
      );
    put('Ann Author/Alone/alone.m4b', m4b({ seconds: 600, title: 'Alone', author: 'Ann Author', chapters: [{ title: 'Chapter 1', start: 0 }] }));
    put('Velvet Author/Night Pages/night.epub', epub({ title: 'Night Pages', author: 'Velvet Author', subjects: ['Erotica'], chapters: 2 }));
    put('Velvet Author/Night Pages - A Voice/night.mp3', mp3(300, { title: 'Night Pages', album: 'Night Pages', artist: 'Velvet Author' }));
    return root;
  }

  test('comes from the same book as an EPUB, whatever the two are called exactly', async () => {
    r = await readerServer({ lib: null, books: library() });
    const { admin, reader } = await twoUsers(r);
    const list = (await r.call('GET', '/api/books', { token: admin })).body as { id: number; kind: string; title: string }[];
    const audio = list.find((b) => b.kind === 'audiobook' && b.title.startsWith('The Long Road'))!;
    const ebook = list.find((b) => b.kind === 'ebook' && b.title.startsWith('The Long Road'))!;
    const text = (await r.call('GET', `/api/books/${audio.id}/text`, { token: reader })).body;
    assert.deepEqual(text.ebook, { id: ebook.id, title: ebook.title });
    assert.deepEqual(
      text.sections.map((s: { title: string; start: number }) => [s.title, s.start]),
      [
        ['Chapter 1', 0],
        ['Chapter 2', 201],
        ['Chapter 3', 403],
      ],
    );
    const first = text.sections[0].lines;
    assert.deepEqual(first[0], { start: 0, text: 'Chapter 1', heading: true });
    assert.match(first[1].text, /^Paragraph 1 of chapter 1/);
    assert.ok(first[30].start > 180 && first[30].start < 201);
    // the two are each other's other form on their pages too
    const detail = (await r.call('GET', `/api/books/${audio.id}`, { token: reader })).body;
    assert.deepEqual(
      detail.other_formats.map((o: { id: number }) => o.id),
      [ebook.id],
    );
  });

  test('no ebook, no text; an ebook has none; an 18+ ebook stays hidden', async () => {
    r = await readerServer({ lib: null, books: library() });
    const { admin, reader } = await twoUsers(r);
    const list = (await r.call('GET', '/api/books', { token: admin })).body as { id: number; kind: string; title: string }[];
    const alone = list.find((b) => b.title === 'Alone')!;
    assert.deepEqual((await r.call('GET', `/api/books/${alone.id}/text`, { token: reader })).body, { ebook: null, sections: [] });
    const ebook = list.find((b) => b.kind === 'ebook')!;
    assert.equal((await r.call('GET', `/api/books/${ebook.id}/text`, { token: reader })).status, 400);
    assert.equal((await r.call('GET', '/api/books/999/text', { token: reader })).status, 404);
    assert.equal((await r.call('GET', `/api/books/${alone.id}/text`)).status, 401);
    // an 18+ ebook gives its text only to an account that shows 18+
    const night = list.find((b) => b.kind === 'audiobook' && b.title === 'Night Pages')!;
    assert.deepEqual((await r.call('GET', `/api/books/${night.id}/text`, { token: reader })).body, { ebook: null, sections: [] });
    await r.call('PUT', '/api/me', { token: admin, body: { show_adult: true } });
    assert.equal((await r.call('GET', `/api/books/${night.id}/text`, { token: admin })).body.sections.length, 2);
  });
});
