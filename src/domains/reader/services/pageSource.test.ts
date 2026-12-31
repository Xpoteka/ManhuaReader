import { Platform } from 'react-native';
import { afterEach, describe, expect, it } from 'vitest';

import { again, type PageSource } from './pageSource';

afterEach(() => {
  Platform.OS = 'ios';
});

describe('again', () => {
  const base: PageSource = {
    uri: 'http://s/api/chapters/1/pages/0?slice=1&w=1080',
    cacheKey: 'http://s/api/chapters/1/pages/0?slice=1&w=1080',
    headers: { Authorization: 'Bearer tok' },
  };

  it('returns the same source reference when stallCount and fresh are zero', () => {
    Platform.OS = 'android';
    expect(again(base, 0)).toBe(base);
    expect(again(base, 0, 0)).toBe(base);
  });

  it('adds X-MR-Try on Android only when stallCount > 0', () => {
    Platform.OS = 'android';
    expect(again(base, 2)).toEqual({
      ...base,
      headers: { Authorization: 'Bearer tok', 'X-MR-Try': '2' },
    });

    Platform.OS = 'ios';
    expect(again(base, 2)).toBe(base);

    Platform.OS = 'web';
    expect(again(base, 2)).toBe(base);
  });

  it('appends a cache-busting query param and drops cacheKey when fresh > 0', () => {
    Platform.OS = 'ios';
    expect(again(base, 0, 1)).toEqual({
      uri: 'http://s/api/chapters/1/pages/0?slice=1&w=1080&_r=1',
      cacheKey: undefined,
      headers: { Authorization: 'Bearer tok' },
    });

    const plain: PageSource = { uri: 'http://s/api/chapters/1/pages/0' };
    expect(again(plain, 0, 2)).toEqual({
      uri: 'http://s/api/chapters/1/pages/0?_r=2',
      cacheKey: undefined,
    });
  });

  it('also attaches X-MR-Try on Android when fresh > 0', () => {
    Platform.OS = 'android';
    expect(again(base, 1, 1)).toEqual({
      uri: 'http://s/api/chapters/1/pages/0?slice=1&w=1080&_r=1',
      cacheKey: undefined,
      headers: { Authorization: 'Bearer tok', 'X-MR-Try': '2' },
    });
  });

  it('does not append query params to local file or data URIs', () => {
    Platform.OS = 'ios';
    const local: PageSource = { uri: 'file:///cache/page-0.webp' };
    expect(again(local, 0, 1)).toBe(local);
    const data: PageSource = { uri: 'data:image/png;base64,AAA' };
    expect(again(data, 0, 1)).toBe(data);
  });
});
