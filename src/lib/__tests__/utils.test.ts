import { describe, expect, it } from 'vitest';

import { cn } from '../utils';

describe('cn', () => {
  it('lets a later class win over an earlier one of the same kind', () => {
    expect(cn('p-2 text-ink', 'p-4')).toBe('text-ink p-4');
  });

  it('knows the design system line weights are widths, not colours', () => {
    expect(cn('border-rule border-keyline')).toBe('border-rule border-keyline');
    expect(cn('border-hairline', 'border-heavy')).toBe('border-heavy');
  });

  it('knows the font families', () => {
    expect(cn('font-display', 'font-body')).toBe('font-body');
    expect(cn('font-strong text-seal')).toBe('font-strong text-seal');
  });

  it('drops what is false', () => {
    expect(cn('a', false, null, undefined, { b: true, c: false })).toBe('a b');
  });
});
