import { describe, expect, test } from 'vitest';

import { leadLine, pageHeight, panels, sourceLine } from './taste';
import type { TasteSource, TasteTrait } from './types';

const trait = (label: string, weight: number): TasteTrait => ({ key: `g:${label}`, label, weight, recent: false, from: [] });
const source = (over: Partial<TasteSource> = {}): TasteSource => ({
  domain: 'series',
  id: 1,
  title: 'Sword Saint',
  weight: 1,
  read: 10,
  last_at: null,
  rating: null,
  saved: false,
  dropped: false,
  kind: null,
  cover: null,
  ...over,
});

describe('panels', () => {
  const weights = [1, 0.94, 0.8, 0.8, 0.72, 0.66, 0.58, 0.52, 0.47, 0.39];
  const W = 358;
  const H = 520;
  const out = panels(weights, W, H, 0);

  test('each panel is as big as it counts', () => {
    const total = weights.reduce((a, b) => a + b, 0);
    out.forEach((p, i) => expect((p.width * p.height) / (W * H)).toBeCloseTo(weights[i] / total, 5));
  });

  test('they fill the page without overlapping', () => {
    expect(out.reduce((a, p) => a + p.width * p.height, 0)).toBeCloseTo(W * H, 3);
    for (const [i, a] of out.entries()) {
      expect(a.x + a.width).toBeLessThanOrEqual(W + 0.001);
      expect(a.y + a.height).toBeLessThanOrEqual(H + 0.001);
      for (const b of out.slice(i + 1)) {
        const apart = a.x + a.width <= b.x + 0.001 || b.x + b.width <= a.x + 0.001 || a.y + a.height <= b.y + 0.001 || b.y + b.height <= a.y + 0.001;
        expect(apart).toBe(true);
      }
    }
  });

  test('the strongest is first, at the top left', () => expect([out[0].x, out[0].y]).toEqual([0, 0]));

  test('the gutter lies between panels, never at the edge of the page', () => {
    const [a, b] = panels([1, 1], 100, 40, 8);
    expect(a).toEqual({ x: 0, y: 0, width: 46, height: 40 });
    expect(b).toEqual({ x: 54, y: 0, width: 46, height: 40 });
  });

  test('ten panels on a small phone still have room for a word and a finger', () => {
    // the server sends nothing below a fifth of the strongest
    for (const p of panels([1, 1, 1, 1, 1, 1, 1, 1, 0.2, 0.2], 328, pageHeight(10))) {
      expect(p.width).toBeGreaterThanOrEqual(44);
      expect(p.height).toBeGreaterThanOrEqual(44);
    }
  });

  test('one panel is the page, none is nothing', () => {
    expect(panels([0.4], 300, 200)).toEqual([{ x: 0, y: 0, width: 300, height: 200 }]);
    expect(panels([], 300, 200)).toEqual([]);
    expect(panels([1], 0, 200)).toEqual([]);
  });
});

describe('leadLine', () => {
  const epic = { key: 'epic', label: 'Epic' };
  test('the mood and the two that count the most', () => {
    expect(leadLine({ mood: epic, likes: [trait('Revenge', 1), trait('Fantasy', 0.9), trait('Action', 0.5)] })).toBe(
      'Your reading feels epic lately. Revenge and Fantasy count the most.',
    );
  });
  test('no clear mood, one genre', () => {
    expect(leadLine({ mood: null, likes: [trait('Revenge', 1)] })).toBe('Revenge counts the most.');
    expect(leadLine({ mood: null, likes: [] })).toBe('');
  });
});

describe('sourceLine', () => {
  const now = new Date(2026, 11, 25, 12);
  const at = (d: Date) => d.toISOString();
  test('when it was read and how it was rated', () => {
    expect(sourceLine(source({ last_at: at(new Date(2026, 11, 24, 9)), rating: 90 }), now)).toBe('Last read 24 Dec, rated 9 of 10');
  });
  test('dropped, and what takes away says so', () => {
    expect(sourceLine(source({ dropped: true, rating: 20, weight: -1, last_at: at(now) }), now)).toBe('Dropped, rated 2 of 10, counts against');
  });
  test('never read: saved, or only looked at', () => {
    expect(sourceLine(source({ read: 0, saved: true }), now)).toBe('In your library');
    expect(sourceLine(source({ read: 0 }), now)).toBe('You opened its page');
  });
});
