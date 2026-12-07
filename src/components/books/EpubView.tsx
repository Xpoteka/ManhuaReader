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

export default function EpubView({
  url,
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
  /** Where to open (a CFI), or the start. */
  start: string | null;
  /** Percent. */
  fontSize: number;
  theme: EpubTheme;
  /** A page at a time, or one long scroll. */
  flow?: EpubFlow;
  /** A CFI or a table of contents href to go to; `n` makes the same place count again. */
  goto: { to: string; n: number } | null;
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
  const host = useRef<HTMLDivElement>(null);
  const rendition = useRef<Rendition | null>(null);
  const book = useRef<Book | null>(null);
  // the book's bytes, kept so that changing between pages and scrolling does not load it again
  const bytes = useRef<{ url: string; data: ArrayBuffer } | null>(null);
  // where the reader was, so that changing the way of reading stays at the same place
  const here = useRef<{ url: string; cfi: string } | null>(null);
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const ready = readyFor === `${url}|${flow}`;
  const colours = THEMES[theme] ?? THEMES.paper;

  // Taps, swipes and the wheel land on a clear layer over the page, not in the book's own frame: in the
  // apps that frame comes from another origin, so its events never reach this page (1.6.1).
  const press = useRef<{ x: number; y: number; t: number; id: number } | null>(null);
  const wheelAt = useRef(0);
  const turn = (dir: number) => {
    const r = rendition.current;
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
    const el = host.current;
    if (!el) return;
    (async () => {
      try {
        let data = bytes.current?.url === url ? bytes.current.data : null;
        if (!data) {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`The server answered ${res.status}`);
          data = await res.arrayBuffer();
          bytes.current = { url, data: data.slice(0) };
        } else data = data.slice(0);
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
        r.on('relocated', (loc: Location) => {
          here.current = { url, cfi: loc.start.cfi };
          const spine = (b.spine as unknown as { length: number }).length || 1;
          const displayed = loc.start.displayed;
          // how far: from the book's locations when they are ready, else from the chapter and its page
          let fraction = b.locations.length()
            ? b.locations.percentageFromCfi(loc.start.cfi)
            : (loc.start.index + (displayed.page - 1) / Math.max(1, displayed.total)) / spine;
          if (loc.atEnd) fraction = 1;
          const item = flat.find((t) => t.href.split('#')[0] === loc.start.href) ?? null;
          void onPlace({
            cfi: loc.start.cfi,
            fraction: Math.max(0, Math.min(1, fraction)),
            chapter: item?.label ?? null,
            page: displayed.page ?? null,
            pages: displayed.total ?? null,
            atEnd: !!loc.atEnd,
          });
        });
        // turn pages with the keys (taps, swipes and the wheel go through the layer over the page, below)
        const turn = (dx: number) => void (dx > 0 ? r.next() : r.prev());
        const onKey = (e: KeyboardEvent) => {
          if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') turn(1);
          else if (e.key === 'ArrowLeft' || e.key === 'PageUp') turn(-1);
        };
        r.on('keyup', onKey);
        document.addEventListener('keyup', onKey);
        keys = onKey;
        await r.display((here.current?.url === url ? here.current.cfi : null) || start || undefined);
        if (gone) return;
        setReadyFor(`${url}|${flow}`);
        if (flow === 'scroll') {
          // scrolling back up shows the bars, reading on hides them
          const box = (r as unknown as { manager?: { container?: HTMLElement } }).manager?.container;
          if (box) {
            let mark = box.scrollTop;
            box.addEventListener(
              'scroll',
              () => {
                const top = box.scrollTop;
                if (top - mark > 48) void onBars?.(false);
                else if (mark - top > 48) void onBars?.(true);
                else return;
                mark = top;
              },
              { passive: true },
            );
          }
        }
        // the book's locations make "how far" exact; they take a moment for a long book, so they come after
        const key = `manhuareader.epub-locations.${url.split('?')[0]}`;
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
          try {
            localStorage.setItem(key, b.locations.save());
          } catch {
            // no room: they are made again next time
          }
        }
        if (!gone && r.location) r.reportLocation();
      } catch (e) {
        if (!gone) void onError((e as Error).message || 'This book could not be opened');
      }
    })();
    return () => {
      gone = true;
      if (keys) document.removeEventListener('keyup', keys);
      rendition.current?.destroy();
      book.current?.destroy();
      rendition.current = null;
      book.current = null;
    };
    // the book is opened once per address and way of reading; the other props are applied below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, flow]);

  // colours and size
  useEffect(() => {
    const r = rendition.current;
    if (!r || !ready) return;
    r.themes.default({
      body: { background: `${colours.bg} !important`, color: `${colours.fg} !important`, 'line-height': '1.6' },
      'p, li, div, span, h1, h2, h3, h4, h5, h6, blockquote': { color: `${colours.fg} !important`, background: 'transparent !important' },
      a: { color: `${colours.link} !important` },
      img: { 'max-width': '100% !important', 'max-height': '95vh !important', 'object-fit': 'contain' },
    });
    r.themes.fontSize(`${fontSize}%`);
  }, [ready, colours, fontSize]);

  useEffect(() => {
    if (goto && rendition.current) void rendition.current.display(goto.to);
  }, [goto]);

  useEffect(() => {
    const r = rendition.current;
    if (turnAsk && r) void (turnAsk.dir > 0 ? r.next() : r.prev());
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
          }}>
          Opening the book…
        </div>
      ) : null}
    </div>
  );
}
