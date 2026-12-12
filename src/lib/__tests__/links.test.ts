import { describe, expect, it, vi } from 'vitest';

import { libraryHref, linkStamp, moreHref } from '../links';

describe('links', () => {
  it('a Library link carries only what it asks for, and a fresh stamp', () => {
    vi.setSystemTime(1000);
    expect(libraryHref()).toEqual({ pathname: '/library', params: { t: '1000' } });
    expect(libraryHref({ scope: 'mine', q: '', focus: true, kind: 'ebook', tag: 'Isekai' })).toEqual({
      pathname: '/library',
      params: { t: '1000', kind: 'ebook', tag: 'Isekai', scope: 'mine', q: '', focus: '1' },
    });
    vi.useRealTimers();
  });

  it('See more opens the row\'s own page', () => {
    expect(moreHref('discover')).toEqual({ pathname: '/more/[kind]', params: { kind: 'discover' } });
  });

  it('reads the stamp from a param that may come twice', () => {
    expect(linkStamp({ t: ['5', '6'] })).toBe('5');
    expect(linkStamp({ t: '7' })).toBe('7');
    expect(linkStamp({})).toBeUndefined();
  });
});
