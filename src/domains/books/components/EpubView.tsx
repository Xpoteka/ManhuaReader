'use dom';

/**
 * The EPUB page (1.6.0): epub.js in a DOM component, so it is the page itself on the web and a web view
 * in the apps. Two ways to read (1.6.1): pages, which turn with taps on the left and right thirds, swipes,
 * the arrow keys, the wheel and the reader's buttons (`turn`), where a tap in the middle shows the bars;
 * or one long scroll, where scrolling back up shows the bars and scrolling on hides them. It reports
 * where the reader is (a CFI and how far into the book) and the table of contents; it goes where `goto`
 * says when that changes.
 */
import ePub, { type Book, type Location, type NavItem, type Rendition } from 'epubjs';
import React, { useEffect, useRef, useState } from 'react';
import { t } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

export type EpubTheme = 'paper' | 'sepia' | 'night';
export type EpubFlow = 'pages' | 'scroll';
export type TocItem = { label: string; href: string; depth: number };
export type EpubPlace = { cfi: string; fraction: number; chapter: string | null; page: number | null; pages: number | null; atEnd: boolean };

/** In the apps this page is its own web view (fill it); on the web it sits in the app's page (fill the parent). */
function inApp(): boolean {
  return typeof window !== 'undefined' && !!(window as { ReactNativeWebView?: unknown }).ReactNativeWebView;
}

const THEMES: Record<EpubTheme, { bg: string; fg: string; link: string }> = {
  paper: { bg: '#fbfaf6', fg: '#1a1817', link: '#c02e13' },
  sepia: { bg: '#f4ecd8', fg: '#3b2f22', link: '#8a3a1c' },
  night: { bg: '#000000', fg: '#e8e4dc', link: '#ff7a5c' },
};

/** The page's colours, line spacing and text size. Set before the book is shown, so that the place it opens at is not moved by the text flowing again (1.6.2). */
function applyLook(r: Rendition, colours: { bg: string; fg: string; link: string }, fontSize: number) {
  r.themes.default({
    body: { background: `${colours.bg} !important`, color: `${colours.fg} !important`, 'line-height': '1.6' },
    'p, li, div, span, h1, h2, h3, h4, h5, h6, blockquote': { color: `${colours.fg} !important`, background: 'transparent !important' },
    a: { color: `${colours.link} !important` },
    img: { 'max-width': '100% !important', 'max-height': '95vh !important', 'object-fit': 'contain' },
  });
  r.themes.fontSize(`${fontSize}%`);
}

const LOCATION_LRU_KEY = 'manhuareader.epub-locations-lru';
const MAX_STORED_LOCATIONS = 10;

function saveLocationCache(key: string, value: string): void {
  try {
    const raw = localStorage.getItem(LOCATION_LRU_KEY);
    const list: string[] = raw ? (JSON.parse(raw) as string[]).filter((k) => k !== key) : [];
    list.unshift(key);
    while (list.length > MAX_STORED_LOCATIONS) {
      const oldest = list.pop();
      if (oldest) localStorage.removeItem(oldest);
    }
    localStorage.setItem(key, value);
    localStorage.setItem(LOCATION_LRU_KEY, JSON.stringify(list));
  } catch {
    // storage unavailable or full: locations are generated again next time
  }
}

export default function EpubView({
  url,
  cacheKey,
  start,
  fontSize,
  theme,
  flow = 'pages',
  goto,
  turn: turnAsk = null,
  onPlace,
  onToc,
  onTap,
  onBars,
  onError,
}: {
  url: string;
  /** Stable book identity key (without volatile token / blob URL) for location caching. */
  cacheKey?: string;
  /** Where to open (a CFI), or the start. */
  start: string | null;
  /** Percent. */
  fontSize: number;
  theme: EpubTheme;
  /** A page at a time, or one long scroll. */
  flow?: EpubFlow;
  /** A CFI, a table of contents href or how far into the book (0 to 1) to go to; `n` makes the same place count again. */
  goto: { to: string | number; n: number } | null;
  /** Turn a page (1 on, -1 back); `n` makes the same way count again. */
  turn?: { dir: number; n: number } | null;
  onPlace: (place: EpubPlace) => Promise<void>;
  onToc: (toc: TocItem[]) => Promise<void>;
  onTap: (where: 'middle') => Promise<void>;
  /** Scrolling: show the bars (scrolled back up) or hide them (read on). */
  onBars?: (show: boolean) => Promise<void>;
  onError: (message: string) => Promise<void>;
  dom?: import('expo/dom').DOMProps;
}) {
  useLanguageStamp(); // its texts follow the language
  const host = useRef<HTMLDivElement>(null);
  const rendition = useRef<Rendition | null>(null);
  const book = useRef<Book | null>(null);
  // where the reader was, so that changing the way of reading stays at the same place
  const here = useRef<{ url: string; cfi: string } | null>(null);
  const turned = useRef(false); // the reader moved since the text was last laid out
  /** Goes back to the words being read after the text was laid out again. */
  const keepPlace = useRef<(() => void) | null>(null);
  const stableKey = cacheKey ?? url.split('?')[0];
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const ready = readyFor === `${stableKey}|${flow}`;
  const colours = THEMES[theme] ?? THEMES.paper;
  // the look when the book opens (later changes are applied by the effect below)
  const look = useRef({ colours, fontSize });
  useEffect(() => {
    look.current = { colours, fontSize };
  }, [colours, fontSize]);

  // Taps, swipes and the wheel land on a clear layer over the page, not in the book's own frame: in the
  // apps that frame comes from another origin, so its events never reach this page (1.6.1).
  const press = useRef<{ x: number; y: number; t: number; id: number } | null>(null);
  const wheelAt = useRef(0);
  const turn = (dir: number) => {
    const r = rendition.current;
    turned.current = true;
    if (r) void (dir > 0 ? r.next() : r.prev());
  };
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    press.current = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId };
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    press.current = null;
    if (!p || p.id !== e.pointerId) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - p.t < 800) return turn(dx < 0 ? 1 : -1);
    if (Math.abs(dx) > 12 || Math.abs(dy) > 12) return; // a drag, not a tap
    const box = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - box.left) / Math.max(1, box.width);
    if (rel < 0.3) turn(-1);
    else if (rel > 0.7) turn(1);
    else void onTap('middle');
  };
  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (Date.now() - wheelAt.current < 400 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 20) return;
    wheelAt.current = Date.now();
    turn(e.deltaY + e.deltaX);
  };

  // open the book once
  useEffect(() => {
    let gone = false;
    let keys: ((e: KeyboardEvent) => void) | null = null;
    let scrollEl: HTMLElement | null = null;
    let scrollHandler: (() => void) | null = null;
    let stillTimer: ReturnType<typeof setTimeout> | null = null;
    const el = host.current;
    if (!el) return;
    (async () => {
      try {
        let data: ArrayBuffer;
        if (url.startsWith('data:')) {
          const comma = url.indexOf(',');
          const bin = atob(comma >= 0 ? url.slice(comma + 1) : '');
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          data = bytes.buffer;
        } else {
          const res = await fetch(url);
          if (!res.ok) throw new Error(t('The server answered {status}', { status: res.status }));
          data = await res.arrayBuffer();
        }
        if (gone) return;
        const b = ePub(data);
        book.current = b;
        const r = b.renderTo(
          el,
          (flow === 'scroll'
            ? { width: '100%', height: '100%', flow: 'scrolled', manager: 'continuous', spread: 'none', allowScriptedContent: false }
            : { width: '100%', height: '100%', flow: 'paginated', spread: 'auto', minSpreadWidth: 900, allowScriptedContent: false }) as never,
        );
        rendition.current = r;
        applyLook(r, look.current.colours, look.current.fontSize);
        if (flow === 'scroll') {
          // a tap on the text shows or hides the bars, where the book's frame lets this page listen
          r.hooks.content.register((contents: { document: Document }) => {
            try {
              let down: { x: number; y: number } | null = null;
              contents.document.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
              contents.document.addEventListener('pointerup', (e) => {
                const d = down;
                down = null;
                if (d && Math.abs(e.clientX - d.x) <= 12 && Math.abs(e.clientY - d.y) <= 12) void onTap('middle');
              });
            } catch {
              // a frame this page can't reach: scrolling still shows and hides the bars
            }
          });
        }
        await b.ready;
        const nav = await b.loaded.navigation;
        const flat: TocItem[] = [];
        const walk = (items: NavItem[], depth: number) => {
          for (const i of items) {
            flat.push({ label: i.label.trim(), href: i.href, depth });
            if (i.subitems?.length) walk(i.subitems, depth + 1);
          }
        };
        walk(nav.toc, 0);
        void onToc(flat);
        // While the text is laid out again (rotation, window, text size) epub.js reports places of its own, each
        // at the start of a page and so a little earlier: the words being read stay the place through it, and
        // read as pages also after it, until the reader turns one (1.47.0)
        let hold: string | null = null;
        let laying = 0;
        const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
        /** Waits until the chapters around the place have their new height (1.5 s at most). */
        const steady = async () => {
          for (let i = 0, same = 0, was = -1; i < 15 && same < 3; i++) {
            await wait(100);
            const box = (r as unknown as { manager?: { container?: HTMLElement } }).manager?.container;
            const h = box ? box.scrollHeight * 100_000 + box.scrollWidth : 0;
            same = h === was ? same + 1 : 0;
            was = h;
          }
        };
        const stay = async () => {
          const at = hold ?? (here.current?.url === stableKey ? here.current.cfi : null);
          if (!at) return;
          hold = at;
          turned.current = false;
          const mine = ++laying;
          const late = () => gone || mine !== laying;
          await wait(0); // after epub.js' own move to the page's start
          if (late()) return;
          await r.display(at).catch(() => {});
          // the first time epub.js measures the text before it has its new shape, and lands beside the place
          await steady();
          if (late()) return;
          await r.display(at).catch(() => {});
          await steady();
          if (!late()) hold = null;
        };
        keepPlace.current = () => void stay();
        r.on('resized', () => void stay());
        // Scroll: the place is the line at the top of the screen, to the word (1.6.2); epub.js only knows the
        // paragraph there, and says nothing while the reader scrolls within one
        const container = () => (r as unknown as { manager?: { container?: HTMLElement } }).manager?.container;
        const topLine = (): string | null => {
          const box = container();
          if (!box) return null;
          const top = box.getBoundingClientRect().top + 2;
          try {
            for (const c of r.getContents() as unknown as { document: Document; cfiFromRange: (range: Range) => string }[]) {
              const frame = c.document?.defaultView?.frameElement as HTMLElement | null | undefined;
              if (!frame) continue;
              const f = frame.getBoundingClientRect();
              if (f.top > top || f.bottom <= top) continue;
              const d = c.document as Document & {
                caretRangeFromPoint?: (x: number, y: number) => Range | null;
                caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
              };
              for (let y = top - f.top; y < top - f.top + 160; y += 6) {
                let range: Range | null = null;
                if (d.caretRangeFromPoint) range = d.caretRangeFromPoint(f.width / 2, y);
                else if (d.caretPositionFromPoint) {
                  const at = d.caretPositionFromPoint(f.width / 2, y);
                  if (at) {
                    range = d.createRange();
                    range.setStart(at.offsetNode, at.offset);
                  }
                }
                if (!range || range.startContainer.nodeType !== Node.TEXT_NODE) continue;
                // a line mostly above the top is not the one being read: look further down
                const one = range.cloneRange();
                if (one.startOffset < (one.startContainer.textContent?.length ?? 0)) one.setEnd(one.startContainer, one.startOffset + 1);
                const line = one.getBoundingClientRect();
                if (line.height && line.top + line.height / 2 < top - f.top) continue;
                return c.cfiFromRange(range);
              }
            }
          } catch {
            // a frame this page can't reach: the paragraph epub.js knows
          }
          return null;
        };
        let last: EpubPlace | null = null;
        const target = (here.current?.url === stableKey ? here.current.cfi : null) || start || undefined;
        turned.current = false;
        r.on('relocated', (loc: Location) => {
          // Pages: epub.js names a place by the start of its page, a little before the words it was asked for;
          // until the reader turns, the place stays those words, so that it does not creep back (1.6.2)
          const asked = flow === 'pages' && !turned.current ? (here.current?.url === stableKey ? here.current.cfi : (target ?? null)) : null;
          const cfi = hold ?? (flow === 'scroll' ? topLine() : null) ?? asked ?? loc.start.cfi;
          here.current = { url: stableKey, cfi };
          const spine = (b.spine as unknown as { length: number }).length || 1;
          const displayed = loc.start.displayed;
          // how far: from the book's locations when they are ready, else from the chapter and its page
          let fraction = b.locations.length()
            ? b.locations.percentageFromCfi(loc.start.cfi)
            : (loc.start.index + (displayed.page - 1) / Math.max(1, displayed.total)) / spine;
          // read as a scroll, epub.js says "at the end" as soon as the last chapter is in view; the end is
          // the bottom of that chapter (1.6.2: a book was marked finished, and so opened at its start again)
          const box = container();
          const atEnd = !!loc.atEnd && (flow !== 'scroll' || !box || box.scrollTop + box.clientHeight >= box.scrollHeight - 4);
          if (atEnd) fraction = 1;
          const item = flat.find((t) => t.href.split('#')[0] === loc.start.href) ?? null;
          last = {
            cfi,
            fraction: Math.max(0, Math.min(1, fraction)),
            chapter: item?.label ?? null,
            page: displayed.page ?? null,
            pages: displayed.total ?? null,
            atEnd,
          };
          void onPlace(last);
        });
        // turn pages with the keys (taps, swipes and the wheel go through the layer over the page, below)
        const turn = (dx: number) => {
          turned.current = true;
          void (dx > 0 ? r.next() : r.prev());
        };
        const onKey = (e: KeyboardEvent) => {
          if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') turn(1);
          else if (e.key === 'ArrowLeft' || e.key === 'PageUp') turn(-1);
        };
        r.on('keyup', onKey);
        document.addEventListener('keyup', onKey);
        keys = onKey;
        if (flow === 'scroll' && target) {
          // read as a scroll, the chapters around the place are added after it is shown, and one added above
          // pushes the text down; once they are there, go to the place again (1.6.2)
          await r.display(target);
          await new Promise((done) => setTimeout(done, 500));
          if (gone) return;
        }
        await r.display(target);
        if (gone) return;
        setReadyFor(`${stableKey}|${flow}`);
        if (flow === 'scroll') {
          // scrolling back up shows the bars, reading on hides them; when the scrolling stops, the line at the top is the place
          const box = container();
          if (box) {
            let mark = box.scrollTop;
            scrollEl = box;
            scrollHandler = () => {
              if (stillTimer) clearTimeout(stillTimer);
              stillTimer = setTimeout(() => {
                stillTimer = null;
                const cfi = gone || hold ? null : topLine();
                if (!cfi || !last || cfi === here.current?.cfi) return;
                here.current = { url: stableKey, cfi };
                last = { ...last, cfi };
                void onPlace(last);
              }, 300);
              const top = box.scrollTop;
              if (top - mark > 48) void onBars?.(false);
              else if (mark - top > 48) void onBars?.(true);
              else return;
              mark = top;
            };
            box.addEventListener('scroll', scrollHandler, { passive: true });
          }
        }
        // the book's locations make "how far" exact; they take a moment for a long book, so they come after
        const key = `manhuareader.epub-locations.${stableKey}`;
        const saved = (() => {
          try {
            return localStorage.getItem(key);
          } catch {
            return null;
          }
        })();
        if (saved) b.locations.load(saved);
        else {
          await b.locations.generate(1200);
          if (!gone) saveLocationCache(key, b.locations.save());
        }
        if (!gone && r.location) r.reportLocation();
      } catch (e) {
        if (!gone) void onError((e as Error).message || t('This book could not be opened'));
      }
    })();
    return () => {
      gone = true;
      keepPlace.current = null;
      if (stillTimer) clearTimeout(stillTimer);
      if (scrollEl && scrollHandler) scrollEl.removeEventListener('scroll', scrollHandler);
      if (keys) document.removeEventListener('keyup', keys);
      rendition.current?.destroy();
      book.current?.destroy();
      rendition.current = null;
      book.current = null;
    };
    // the book is opened once per address and way of reading; the other props are applied below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, flow]);

  // colours and size, changed while reading: the text flows again, so go back to the same words
  const shown = useRef<{ colours: typeof colours; fontSize: number } | null>(null);
  useEffect(() => {
    const r = rendition.current;
    if (!r || !ready) return;
    const was = shown.current;
    shown.current = { colours, fontSize };
    if (!was || (was.colours === colours && was.fontSize === fontSize)) return; // already applied when the book opened
    applyLook(r, colours, fontSize);
    if (was.fontSize !== fontSize) keepPlace.current?.();
  }, [ready, colours, fontSize]);

  useEffect(() => {
    const r = rendition.current;
    const b = book.current;
    if (!goto || !r || !b) return;
    let to = goto.to;
    if (typeof to === 'number') {
      const far = Math.min(1, Math.max(0, to));
      if (b.locations.length()) to = b.locations.cfiFromPercentage(far);
      else {
        // the book is still being measured: the chapter that lies about there
        const spine = b.spine as unknown as { length: number; get: (i: number) => { href: string } | null };
        to = spine.get(Math.min(spine.length - 1, Math.floor(far * spine.length)))?.href ?? '';
      }
      if (!to) return;
    }
    turned.current = true;
    void r.display(to);
  }, [goto]);

  useEffect(() => {
    const r = rendition.current;
    if (!turnAsk || !r) return;
    turned.current = true;
    void (turnAsk.dir > 0 ? r.next() : r.prev());
  }, [turnAsk]);

  return (
    <div style={{ position: inApp() ? 'fixed' : 'absolute', inset: 0, background: colours.bg, display: 'flex', flexDirection: 'column' }}>
      <div ref={host} data-testid="epub-host" style={{ flex: 1, minHeight: 0, margin: '16px 4px 8px', overflow: 'hidden' }} />
      {flow === 'pages' ? (
        <div
          data-testid="epub-touch"
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={() => (press.current = null)}
          onWheel={onWheel}
          style={{ position: 'absolute', inset: 0, zIndex: 1, touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', cursor: 'default' }}
        />
      ) : null}
      {!ready ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: colours.fg,
            fontFamily: 'system-ui, sans-serif',
            fontSize: 14,
          }}>{t('Opening the book…')}</div>
      ) : null}
    </div>
  );
}
