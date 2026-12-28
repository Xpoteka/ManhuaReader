import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { palette } from '@/shared/lib/palette';
import { hsl, tokensOf } from '@/shared/lib/tokens';

import { BOOK_COLORS } from './looks';

const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe('the colours of a book', () => {
  it('writes tokens the way global.css does', () => {
    const css = readFileSync('src/global.css', 'utf8');
    const [paper, night] = css.split('.dark:root');
    expect(hsl('#ffffff')).toBe('0.0 0.0% 100.0%');
    for (const [part, colors] of [[paper, palette.light], [night, palette.dark]] as const)
      for (const name of ['background', 'foreground', 'card', 'popover', 'muted', 'muted-foreground', 'border', 'keyline', 'seal-ink'] as const)
        expect(part, name).toContain(`--${name}: ${tokensOf(colors)[`--${name}`]};`);
  });

  it.each(Object.entries(BOOK_COLORS))('%s can be read: text, quiet text and the seal on its page and its sheets', (_name, c) => {
    for (const on of [c.bg, c.popover]) {
      expect(contrast(c.text, on)).toBeGreaterThan(7);
      expect(contrast(c.muted, on)).toBeGreaterThan(4.5);
      expect(contrast(c.sealInk, on)).toBeGreaterThan(4.5);
    }
  });
});
