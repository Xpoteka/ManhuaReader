// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import PdfView from './PdfView';

const { getPageMock, cleanupMock, renderMock, destroyMock, getDocumentMock } = vi.hoisted(() => {
  const cleanupMock = vi.fn();
  const renderMock = vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() }));
  const getPageMock = vi.fn(async (_n: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
    render: renderMock,
    cleanup: cleanupMock,
  }));
  const destroyMock = vi.fn(async () => {});
  // pdf.js 6: a document is destroyed through its loading task
  const getDocumentMock = vi.fn(() => {
    const loadingTask = { destroy: destroyMock, promise: undefined as unknown };
    loadingTask.promise = Promise.resolve({ numPages: 100, getPage: getPageMock, loadingTask });
    return loadingTask;
  });
  return { getPageMock, cleanupMock, renderMock, destroyMock, getDocumentMock };
});

vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({ getDocument: getDocumentMock }));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.mjs', () => ({}));

beforeEach(() => {
  getPageMock.mockClear();
  cleanupMock.mockClear();
  renderMock.mockClear();
  destroyMock.mockClear();
  getDocumentMock.mockClear();
  vi.useFakeTimers();

  // Stub ResizeObserver & canvas getContext in jsdom
  let roCallback: (() => void) | null = null;
  (globalThis as unknown as { ResizeObserver: unknown; __triggerRO?: () => void }).ResizeObserver = class {
    constructor(cb: () => void) {
      roCallback = cb;
    }
    observe() {
      roCallback?.();
    }
    disconnect() {}
  };
  (globalThis as unknown as { __triggerRO?: () => void }).__triggerRO = () => roCallback?.();
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({}) as CanvasRenderingContext2D) as never;
  Element.prototype.scrollIntoView = vi.fn();
});

describe('PdfView memory safety', () => {
  it('probes only page 1 on open and evicts offscreen canvases when scrolling through a 100-page PDF', async () => {
    const onPlace = vi.fn(async () => {});
    const onTap = vi.fn(async () => {});
    const onError = vi.fn(async () => {});

    const { getByTestId, unmount } = render(
      <PdfView url="http://nas/book.pdf" start={0} goto={null} night={false} onPlace={onPlace} onTap={onTap} onError={onError} />,
    );

    const scroller = getByTestId('pdf-scroller') as HTMLDivElement;
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 416 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 800 });
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 100 * 540 });

    // Let getDocument + page 1 probe settle
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Only page 1 was probed upfront (not all 100 pages!) and 256 KB Range chunks were requested for high-RTT mobile links
    expect(getDocumentMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'http://nas/book.pdf', disableAutoFetch: true, disableStream: false, disableRange: false, rangeChunkSize: 262144 }),
    );
    expect(getPageMock).toHaveBeenCalledTimes(1);
    expect(cleanupMock).toHaveBeenCalledTimes(1);

    // Assign realistic offsetTop/offsetHeight to the 100 page containers so scroll eviction can run
    const boxes = Array.from(scroller.querySelectorAll<HTMLDivElement>('div[data-page]'));
    expect(boxes.length).toBe(100);
    boxes.forEach((box, i) => {
      Object.defineProperty(box, 'offsetTop', { configurable: true, value: i * 540 });
      Object.defineProperty(box, 'offsetHeight', { configurable: true, value: 532 });
    });

    // Trigger resize observer width update & initial draw at scrollTop = 0
    await act(async () => {
      (globalThis as unknown as { __triggerRO?: () => void }).__triggerRO?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Now jump far down the PDF (page 60 -> y = 32400)
    await act(async () => {
      scroller.scrollTop = 60 * 540;
      scroller.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(200);
      await Promise.resolve();
      await Promise.resolve();
    });

    const canvases = Array.from(scroller.querySelectorAll<HTMLCanvasElement>('canvas[data-page]'));
    const activeCanvases = canvases.filter((c) => c.width > 0 && c.height > 0);
    // Page 0 was evicted back to 0x0, and total active canvases stay tightly bounded
    expect(canvases[0].width).toBe(0);
    expect(canvases[0].height).toBe(0);
    expect(activeCanvases.length).toBeGreaterThan(0);
    expect(activeCanvases.length).toBeLessThanOrEqual(12);
    expect(cleanupMock.mock.calls.length).toBeGreaterThan(1);

    unmount();
    expect(destroyMock).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
