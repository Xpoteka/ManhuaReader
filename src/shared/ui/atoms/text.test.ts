import { describe, expect, it, vi } from 'vitest';

import { cn } from '@/shared/lib/utils';
import { resolveTextClass, type TextVariant } from './text';

vi.mock('@rn-primitives/slot', () => ({ Text: 'Text' }));

const VARIANTS: TextVariant[] = [
  'display',
  'title-xl',
  'title',
  'heading',
  'subheading',
  'body',
  'ui',
  'ui-strong',
  'muted',
  'caption',
  'caption-strong',
  'stamp',
  'nombre',
];

describe('resolveTextClass fast path', () => {
  it('produces clean deduplicated classes for every variant without textClass or className', () => {
    for (const v of VARIANTS) {
      const cls = resolveTextClass(v, undefined, undefined);
      expect(cls).toBe(cn(cls));
    }
    // muted overrides text-foreground with text-muted-foreground cleanly
    expect(resolveTextClass('muted', undefined, undefined)).toContain('text-muted-foreground');
    expect(resolveTextClass('muted', undefined, undefined)).not.toContain('text-foreground');
  });

  it('matches full precedence when className or textClass is supplied', () => {
    expect(resolveTextClass('ui', undefined, 'text-seal')).toContain('text-seal');
    expect(resolveTextClass('ui', undefined, 'text-seal')).not.toContain('text-foreground');

    // Parent textClass wins over default body, explicit variant wins over parent textClass, className wins over all
    const fromParent = resolveTextClass(undefined, 'text-sm text-seal', undefined);
    expect(fromParent).toContain('text-sm');
    expect(fromParent).toContain('text-seal');

    const variantOverParent = resolveTextClass('heading', 'text-sm text-seal', undefined);
    expect(variantOverParent).toContain('text-xl');
    expect(variantOverParent).toContain('text-foreground');

    const explicitWin = resolveTextClass('heading', 'text-sm', 'text-destructive');
    expect(explicitWin).toContain('text-destructive');
  });
});
