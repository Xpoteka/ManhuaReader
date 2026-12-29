'use dom';

/**
 * The PDF page (1.6.0): pdf.js in a DOM component (the page on the web, a web view in the apps). Pages run
 * down in one column at the screen's width, are drawn when they come near, and offscreen canvases are cleared
 * so long PDFs never exhaust mobile WebView memory. It reports the page at the top of the screen; it scrolls
 * to `goto` (a page) when that changes. A tap shows the reader's bars.
 */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
// pdf.js parses on this thread when it finds its worker code here (no separate worker file to serve)
import * as worker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { useEffect, useRef, useState } from 'react';
import { t } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;

export type PdfPlace = { page: number; pages: number; fraction: number };

const RENDER_MARGIN_PX = 1500;
const EVICT_MARGIN_PX = 2500;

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
  useLanguageStamp(); // its texts follow the language
  const scroller = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<{ w: number; h: number }[]>([]);
  const doc = useRef<pdfjs.PDFDocumentProxy | null>(null);
  const drawn = useRef(new Set<number>());
  const tasks = useRef(new Map<number, { cancel: () => void }>());
  const [width, setWidth] = useState(0);

  useEffect(() => {
    let gone = false;
    drawn.current.clear();
    (async () => {
      try {
        let d: pdfjs.PDFDocumentProxy;
        try {
          // Stream pages via HTTP Range requests (server/bookroutes.ts sendFile) instead of holding the entire PDF in RAM.
          // 256 KB Range chunks (4x pdf.js default 64 KB) cut high-RTT mobile round-trips by 4x (docs/resilient-reading-paper.md §7.3).
          d = await pdfjs.getDocument({ url, disableAutoFetch: true, disableStream: false, disableRange: false, rangeChunkSize: 262144 }).promise;
        } catch {
          const res = await fetch(url);
          if (!res.ok) throw new Error(t('The server answered {status}', { status: res.status }));
          const data = new Uint8Array(await res.arrayBuffer());
          d = await pdfjs.getDocument({ data }).promise;
        }
        if (gone) {
          void d.loadingTask.destroy();
          return;
        }
        doc.current = d;
        // Probe only page 1 on open so a 500-page PDF doesn't parse every page dictionary upfront;
        // pages with a different aspect ratio refine lazily as they come into view.
        const first = await d.getPage(1);
        const v1 = first.getViewport({ scale: 1 });
        const fallback = { w: v1.width, h: v1.height };
        first.cleanup();
        if (gone) return;
        const sizes = Array.from({ length: d.numPages }, () => fallback);
        setPages(sizes);
      } catch (e) {
        if (!gone) void onError((e as Error).message || t('This PDF could not be opened'));
      }
    })();
    const taskMap = tasks.current;
    const drawnSet = drawn.current;
    return () => {
      gone = true;
      for (const task of taskMap.values()) task.cancel();
      taskMap.clear();
      drawnSet.clear();
      void doc.current?.loadingTask.destroy();
      doc.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const next = Math.min(el.clientWidth - 16, 1000);
      setWidth((prev) => {
        if (prev === next) return prev;
        drawn.current.clear();
        return next;
      });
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

  // draw pages near the screen, evict offscreen canvases to keep WebView memory bounded, report the page at the top
  useEffect(() => {
    const el = scroller.current;
    if (!el || !pages.length || !width) return;
    let disposed = false;

    const evict = (i: number) => {
      const running = tasks.current.get(i);
      if (running) {
        running.cancel();
        tasks.current.delete(i);
      }
      if (!drawn.current.delete(i)) return;
      const canvas = el.querySelector<HTMLCanvasElement>(`canvas[data-page="${i}"]`);
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };

    const draw = async (i: number) => {
      if (disposed || drawn.current.has(i) || !doc.current) return;
      drawn.current.add(i);
      const canvas = el.querySelector<HTMLCanvasElement>(`canvas[data-page="${i}"]`);
      if (!canvas) {
        drawn.current.delete(i);
        return;
      }
      try {
        const p = await doc.current.getPage(i + 1);
        if (disposed || !drawn.current.has(i)) {
          p.cleanup();
          return;
        }
        const base = p.getViewport({ scale: 1 });
        // Update page box height lazily if this page has a different orientation/size than page 1
        const box = el.querySelector<HTMLElement>(`div[data-page="${i}"]`);
        if (box) {
          const expectedH = (width * base.height) / base.width;
          if (Math.abs(box.offsetHeight - expectedH) > 2) box.style.height = `${expectedH}px`;
        }
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const v = p.getViewport({ scale: (width / base.width) * ratio });
        canvas.width = Math.round(v.width);
        canvas.height = Math.round(v.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          p.cleanup();
          return;
        }
        const renderTask = p.render({ canvas, canvasContext: ctx, viewport: v } as never);
        tasks.current.set(i, renderTask);
        try {
          await renderTask.promise;
        } finally {
          if (tasks.current.get(i) === renderTask) tasks.current.delete(i);
          p.cleanup();
        }
      } catch {
        // cancelled or failed: allow retry when scrolled near again
        drawn.current.delete(i);
      }
    };

    const check = () => {
      if (disposed || el.clientHeight <= 0) return;
      const top = el.scrollTop;
      const bottom = top + el.clientHeight;
      let current = 0;
      for (const node of el.querySelectorAll<HTMLElement>('div[data-page]')) {
        const h = node.offsetHeight;
        if (h <= 0) continue;
        const i = Number(node.dataset.page);
        const y = node.offsetTop;
        if (y <= top + el.clientHeight * 0.3) current = i;
        if (y + h > top - RENDER_MARGIN_PX && y < bottom + RENDER_MARGIN_PX) void draw(i);
        else if (y + h < top - EVICT_MARGIN_PX || y > bottom + EVICT_MARGIN_PX) evict(i);
      }
      const atEnd = top + el.clientHeight >= el.scrollHeight - 4;
      void onPlace({ page: current, pages: pages.length, fraction: atEnd ? 1 : pages.length > 1 ? current / pages.length : 0 });
    };

    check();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        check();
      }, 150);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    const drawnSet = drawn.current;
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      el.removeEventListener('scroll', onScroll);
      for (const i of [...drawnSet]) evict(i);
    };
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
          <canvas data-page={i} width={0} height={0} style={{ width: '100%', height: '100%', display: 'block', filter: night ? 'invert(0.9) hue-rotate(180deg)' : undefined }} />
        </div>
      ))}
    </div>
  );
}
