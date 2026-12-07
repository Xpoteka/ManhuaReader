'use dom';

/**
 * The EPUB page (1.6.0): epub.js in a DOM component, so it is the page itself on the web and a web view
 * in the apps. Pages turn with taps on the left and right thirds, swipes, the arrow keys and the wheel;
 * a tap in the middle shows the reader's bars. It reports where the reader is (a CFI and how far into
 * the book) and the table of contents; it goes where `goto` says when that changes.
 */
import ePub, { type Book, type Location, type NavItem, type Rendition } from 'epubjs';
import { useEffect, useRef, useState } from 'react';

export type EpubTheme = 'paper' | 'sepia' | 'night';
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
  goto,
  onPlace,
  onToc,
  onTap,
  onError,
}: {
  url: string;
  /** Where to open (a CFI), or the start. */
  start: string | null;
  /** Percent. */
  fontSize: number;
  theme: EpubTheme;
  /** A CFI or a table of contents href to go to; `n` makes the same place count again. */
  goto: { to: string; n: number } | null;
  onPlace: (place: EpubPlace) => Promise<void>;
  onToc: (toc: TocItem[]) => Promise<void>;
  onTap: (where: 'middle') => Promise<void>;
  onError: (message: string) => Promise<void>;
  dom?: import('expo/dom').DOMProps;
}) {
  const host = useRef<HTMLDivElement>(null);
  const rendition = useRef<Rendition | null>(null);
  const book = useRef<Book | null>(null);
  const [ready, setReady] = useState(false);
  const colours = THEMES[theme] ?? THEMES.paper;

  // open the book once
  useEffect(() => {
    let gone = false;
    const el = host.current;
    if (!el) return;
    (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`The server answered ${res.status}`);
        const data = await res.arrayBuffer();
        if (gone) return;
        const b = ePub(data);
        book.current = b;
        const r = b.renderTo(el, {
          width: '100%',
          height: '100%',
          flow: 'paginated',
          spread: 'auto',
          minSpreadWidth: 900,
          allowScriptedContent: false,
        } as never);
        rendition.current = r;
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
        // turn pages: taps on the thirds, swipes, keys, the wheel
        let touch: { x: number; y: number; t: number } | null = null;
        const turn = (dx: number) => void (dx > 0 ? r.next() : r.prev());
        r.on('click', (e: MouseEvent) => {
          const frame = (e.view as Window | null)?.frameElement as HTMLElement | null;
          const x = (frame?.getBoundingClientRect().left ?? 0) + e.clientX;
          const w = el.getBoundingClientRect().width;
          const rel = (x - el.getBoundingClientRect().left) / w;
          if (window.getSelection()?.toString() || (e.view as Window | null)?.getSelection()?.toString()) return;
          if (rel < 0.3) turn(-1);
          else if (rel > 0.7) turn(1);
          else void onTap('middle');
        });
        r.on('touchstart', (e: TouchEvent) => {
          const p = e.changedTouches[0];
          touch = { x: p.screenX, y: p.screenY, t: Date.now() };
        });
        r.on('touchend', (e: TouchEvent) => {
          const p = e.changedTouches[0];
          if (!touch) return;
          const dx = p.screenX - touch.x;
          const dy = p.screenY - touch.y;
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - touch.t < 800) turn(dx < 0 ? 1 : -1);
          touch = null;
        });
        const onKey = (e: KeyboardEvent) => {
          if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') turn(1);
          else if (e.key === 'ArrowLeft' || e.key === 'PageUp') turn(-1);
        };
        r.on('keyup', onKey);
        document.addEventListener('keyup', onKey);
        let wheelAt = 0;
        el.addEventListener(
          'wheel',
          (e) => {
            if (Date.now() - wheelAt < 400 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 20) return;
            wheelAt = Date.now();
            turn(e.deltaY + e.deltaX);
          },
          { passive: true },
        );
        await r.display(start || undefined);
        setReady(true);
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
      rendition.current?.destroy();
      book.current?.destroy();
      rendition.current = null;
      book.current = null;
    };
    // the book is opened once per address; the other props are applied below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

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

  return (
    <div style={{ position: inApp() ? 'fixed' : 'absolute', inset: 0, background: colours.bg, display: 'flex', flexDirection: 'column' }}>
      <div ref={host} data-testid="epub-host" style={{ flex: 1, minHeight: 0, margin: '16px 4px 8px', overflow: 'hidden' }} />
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
