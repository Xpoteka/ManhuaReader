import { describe, expect, it } from 'vitest';

import { MAX_ZOOM, pictureSize, reach, zoomAround, zoomStrip } from './zoom';

const screen = { w: 400, h: 800 };
const page = { w: 400, h: 600 };
const one = { scale: 1, x: 0, y: 0 };

describe('zoom', () => {
  it('keeps what is between the fingers between them', () => {
    const f = { x: 300, y: 400 };
    const z = zoomAround(one, 2, f, f, screen, page);
    expect(z).toEqual({ scale: 2, x: -100, y: 0 });
    // the point under the fingers: (300 - 200) from the middle, doubled, moved back by 100
    expect(200 + z.x + z.scale * 100).toBe(300);
  });
  it('never shows an edge, and stays between the page and the most', () => {
    expect(zoomAround(one, 2, { x: 400, y: 800 }, { x: 0, y: 0 }, screen, page)).toEqual({ scale: 2, x: -200, y: -200 });
    expect(zoomAround(one, 0.5, { x: 9, y: 9 }, { x: 90, y: 90 }, screen, page)).toEqual({ scale: 1, x: 0, y: 0 });
    expect(zoomAround(one, 99, { x: 200, y: 400 }, { x: 200, y: 400 }, screen, page).scale).toBe(MAX_ZOOM);
    expect(reach(300, 400, 1)).toBe(0);
  });
  it('knows how large a page is drawn', () => {
    expect(pictureSize({ width: 800, height: 1200 }, 400, 800)).toEqual({ w: 400, h: 600 });
    expect(pictureSize({ width: null, height: null }, 400, 800)).toEqual({ w: 400, h: 800 });
  });
  it('zooms the strip around the fingers, scrolling it along', () => {
    const f = { x: 100, y: 400 };
    const z = zoomStrip({ scale: 1, x: 0, scroll: 1000 }, 2, f, f, 400);
    expect(z).toEqual({ scale: 2, x: -100, scroll: 1200 }); // 1400 of the strip was at 400 down, and still is
    expect(zoomStrip(z, 0.5, f, f, 400)).toEqual({ scale: 1, x: 0, scroll: 1000 });
    expect(zoomStrip({ scale: 1, x: 0, scroll: 0 }, 2, { x: 0, y: 0 }, { x: 50, y: 50 }, 400)).toEqual({ scale: 2, x: 0, scroll: 0 });
  });
});
