'use dom';

/**
 * The PDF page (1.6.0): pdf.js in a DOM component (the page on the web, a web view in the apps). Pages run
 * down in one column at the screen's width and are drawn when they come near. It reports the page at the
 * top of the screen; it scrolls to `goto` (a page) when that changes. A tap shows the reader's bars.
 */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
// pdf.js parses on this thread when it finds its worker code here (no separate worker file to serve)
import * as worker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { useEffect, useRef, useState } from 'react';
import { t } from '@/shared/i18n/i18n';

(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;

export type PdfPlace = { page: number; pages: number; fraction: number };

function inApp(): boolean {
  return typeof window !== 'undefined' && !!(window as { ReactNativeWebView?: unknown }).ReactNativeWebView;
}

export default function PdfView({
  url,
  start,
  goto,
  night,
  onPlace,
  onTap,
  onError,
}: {
  url: string;
  /** The page to open at (0-based). */
  start: number;
  goto: { page: number; n: number } | null;
  /** Night: pages darkened, for reading in the dark. */
  night: boolean;
  onPlace: (place: PdfPlace) => Promise<void>;
  onTap: (where: 'middle') => Promise<void>;
  onError: (message: string) => Promise<void>;
  dom?: import('expo/dom').DOMProps;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<{ w: number; h: number }[]>([]);
  const doc = useRef<pdfjs.PDFDocumentProxy | null>(null);
  const drawn = useRef(new Set<number>());
  const [width, setWidth] = useState(0);

  useEffect(() => {
    let gone = false;
    (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(t('The server answered {status}', { status: res.status }));
        const data = new Uint8Array(await res.arrayBuffer());
        const d = await pdfjs.getDocument({ data }).promise;
        if (gone) return;
        doc.current = d;
        const sizes: { w: number; h: number }[] = [];
        for (let i = 1; i <= d.numPages; i++) {
          const p = await d.getPage(i);
          const v = p.getViewport({ scale: 1 });
          sizes.push({ w: v.width, h: v.height });
        }
        if (!gone) setPages(sizes);
      } catch (e) {
        if (!gone) void onError((e as Error).message || t('This PDF could not be opened'));
      }
    })();
    return () => {
      gone = true;
      void doc.current?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setWidth(Math.min(el.clientWidth - 16, 1000));
      drawn.current.clear();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // first open: the saved page
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !pages.length || !width) return;
    opened.current = true;
    requestAnimationFrame(() => scroller.current?.querySelector(`[data-page="${Math.min(start, pages.length - 1)}"]`)?.scrollIntoView());
  }, [pages, width, start]);

  useEffect(() => {
    if (goto) scroller.current?.querySelector(`[data-page="${goto.page}"]`)?.scrollIntoView();
  }, [goto]);

  // draw pages near the screen; report the page at the top
  useEffect(() => {
    const el = scroller.current;
    if (!el || !pages.length || !width) return;
    const draw = async (i: number) => {
      if (drawn.current.has(i) || !doc.current) return;
      drawn.current.add(i);
      const canvas = el.querySelector<HTMLCanvasElement>(`canvas[data-page="${i}"]`);
      if (!canvas) return;
      const p = await doc.current.getPage(i + 1);
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const v = p.getViewport({ scale: (width / pages[i].w) * ratio });
      canvas.width = v.width;
      canvas.height = v.height;
      await p.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport: v } as never).promise;
    };
    const check = () => {
      const top = el.scrollTop;
      const bottom = top + el.clientHeight;
      let current = 0;
      for (const node of el.querySelectorAll<HTMLElement>('[data-page]')) {
        if (node.tagName === 'CANVAS') continue;
        const i = Number(node.dataset.page);
        const y = node.offsetTop;
        const h = node.offsetHeight;
        if (y <= top + el.clientHeight * 0.3) current = i;
        if (y + h > top - 1500 && y < bottom + 1500) void draw(i);
      }
      const atEnd = top + el.clientHeight >= el.scrollHeight - 4;
      void onPlace({ page: current, pages: pages.length, fraction: atEnd ? 1 : pages.length > 1 ? current / pages.length : 0 });
    };
    check();
    let t: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (t) return;
      t = setTimeout(() => {
        t = null;
        check();
      }, 150);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, width]);

  return (
    <div
      ref={scroller}
      data-testid="pdf-scroller"
      onClick={() => void onTap('middle')}
      style={
        {
          position: inApp() ? 'fixed' : 'absolute',
          inset: 0,
          overflowY: 'auto',
          background: '#2a2927',
          WebkitOverflowScrolling: 'touch',
        } as React.CSSProperties
      }>
      {!pages.length ? (
        <div style={{ color: '#f4f1ea', fontFamily: 'system-ui, sans-serif', fontSize: 14, textAlign: 'center', marginTop: '40vh' }}>{t('Opening the PDF…')}</div>
      ) : null}
      {pages.map((p, i) => (
        <div
          key={i}
          data-page={i}
          style={{ width, height: width ? (width * p.h) / p.w : 0, margin: '8px auto', background: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,.4)' }}>
          <canvas data-page={i} style={{ width: '100%', height: '100%', display: 'block', filter: night ? 'invert(0.9) hue-rotate(180deg)' : undefined }} />
        </div>
      ))}
    </div>
  );
}
