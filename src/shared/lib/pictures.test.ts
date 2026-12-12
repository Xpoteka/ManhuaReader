import { describe, expect, it } from 'vitest';

import { Client } from '@/shared/api/client';
import { pickSize, sizedPath, sizesOf } from './pictures';

const poster = '/api/series/3/art/poster?v=abc&sizes=ms';
const face = '/api/people/9/picture?v=def&sizes=s';
const plain = '/api/series/3/cover';
const other = '/api/books/3/cover';

describe('which copy of a picture to load', () => {
  it('reads the sizes a path offers', () => {
    expect(sizesOf(poster)).toBe('ms');
    expect(sizesOf(face)).toBe('s');
    expect(sizesOf(plain)).toBe('lms'); // a series' own cover: the server makes three sizes (1.25.0)
    expect(sizesOf(other)).toBe('');
    expect(sizesOf('/api/series/3/cover?size=s')).toBe('');
    expect(sizesOf('/api/x?sizes=m')).toBe('m');
  });

  it('takes the smallest copy that is sharp at the width shown', () => {
    // a thumbnail (a 52-point row cover, a 44-point face): the small copy on every phone
    expect(pickSize(poster, 52, 1)).toEqual({ size: 's', first: null });
    expect(pickSize(poster, 52, 2)).toEqual({ size: 's', first: null });
    expect(pickSize(poster, 52, 3)).toEqual({ size: 's', first: null });
    expect(pickSize(face, 44, 3)).toEqual({ size: 's', first: null });
    // 64 points on a 3x screen is too much for it: the middle copy, or the picture itself where there is none
    expect(pickSize(poster, 64, 3)).toEqual({ size: 'm', first: 's' });
    expect(pickSize(face, 64, 3)).toEqual({ size: null, first: 's' });
    // bigger than a thumbnail: only a copy that is really sharp
    expect(pickSize(face, 76, 2)).toEqual({ size: null, first: 's' });
    expect(pickSize(face, 76, 1)).toEqual({ size: 's', first: null });
    // a tile 110 points wide: the middle copy at 2x, the poster itself at 3x (the small one shows first)
    expect(pickSize(poster, 110, 2)).toEqual({ size: 'm', first: 's' });
    expect(pickSize(poster, 110, 3)).toEqual({ size: null, first: 's' });
    // a portrait: there is only a small copy of people, shown first while the picture loads
    expect(pickSize(face, 112, 3)).toEqual({ size: null, first: 's' });
  });

  it('loads the picture itself when nothing says otherwise', () => {
    expect(pickSize(other, 52, 2)).toEqual({ size: null, first: null }); // a picture without smaller copies
    expect(pickSize(poster, undefined, 2)).toEqual({ size: null, first: null }); // nobody said how wide
    expect(pickSize(poster, 40, 0)).toEqual({ size: 's', first: null }); // a scale of nothing counts as one
    expect(pickSize(poster, 60, 8)).toEqual({ size: 'm', first: 's' }); // and no screen counts as more than three
  });

  it("picks a size of a series' own cover, also the large one for a tile (1.25.0)", () => {
    expect(pickSize(plain, 52, 3)).toEqual({ size: 's', first: null });
    expect(pickSize(plain, 70, 3)).toEqual({ size: 'm', first: 's' });
    expect(pickSize(plain, 110, 3)).toEqual({ size: 'l', first: 's' });
    expect(pickSize(plain, 170, 3)).toEqual({ size: 'l', first: 's' });
    expect(pickSize(plain, 300, 3)).toEqual({ size: null, first: 's' }); // a big cover on a series page: as it is
  });

  it('writes the path of a copy', () => {
    expect(sizedPath(poster, 'm')).toBe('/api/series/3/art/poster?v=abc&sizes=ms&size=m');
    expect(sizedPath('/api/x', 's')).toBe('/api/x?size=s');
    expect(sizedPath(poster, null)).toBe(poster);
  });

  it('keeps a picture on the device under a key without the token', () => {
    const c = new Client('http://nas', 'tok');
    expect(c.picture(poster, 's')).toEqual({
      uri: 'http://nas/api/series/3/art/poster?v=abc&sizes=ms&size=s&token=tok',
      cacheKey: 'http://nas/api/series/3/art/poster?v=abc&sizes=ms&size=s',
    });
    expect(c.picture(plain)).toEqual({ uri: 'http://nas/api/series/3/cover?token=tok', cacheKey: 'http://nas/api/series/3/cover' });
  });
});
