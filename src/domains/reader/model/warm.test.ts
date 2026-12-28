import { describe, expect, it } from 'vitest';

import { stripItems } from './layout';
import { WARM_PICTURES, warmItems } from './warm';

const chapter = (heights: number[]) => ({ id: 7, pages: heights.map((height, index) => ({ index, width: 1000, height, url: `/p/${index}` })) });
const pages = (heights: number[], place: { page: number; offset: number }) =>
  warmItems(stripItems([chapter(heights)]), place, 400, 800).map((it) => it.page);

describe('warmItems', () => {
  it('takes what fills two screens from the start of an unread chapter', () => {
    // each page is 600 points high at 400 wide: 0, 1 and 2 reach into the second screen
    expect(pages([1500, 1500, 1500, 1500, 1500, 1500], { page: 0, offset: 0 })).toEqual([0, 1, 2]);
  });
  it('starts at the saved place, and has the page before it too', () => {
    expect(pages([1500, 1500, 1500, 1500, 1500, 1500], { page: 3, offset: 0 })).toEqual([3, 4, 5, 2]);
  });
  it('never takes many small pictures', () => {
    expect(pages(new Array(40).fill(100), { page: 10, offset: 0 })).toHaveLength(WARM_PICTURES);
  });
  it('one long page is enough', () => {
    expect(pages([20_000, 20_000], { page: 0, offset: 0.2 })).toEqual([0]);
  });
  it('a chapter without pages has nothing to load', () => {
    expect(warmItems(stripItems([{ id: 1, pages: [] }]), { page: 0, offset: 0 }, 400, 800)).toEqual([]);
  });
});
