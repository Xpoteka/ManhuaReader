import { expect, test } from 'vitest';

import { miniPlayerPlace } from '../playing';

/** A phone: a floating tab bar of 80 points, a home indicator of 20. */
const phone = { wide: false, tabBarSpace: 80, insetBottom: 20, bars: { shown: true, bottom: 0 }, searching: false };
const place = (segments: string[], over: Partial<typeof phone> = {}) => miniPlayerPlace({ segments, ...phone, ...over });

test('the mini player is on every screen while a book is loaded (1.16.0)', () => {
  // the tabs: above the tab bar
  for (const tab of ['index', 'library', 'calendar', 'settings']) expect(place(['(tabs)', tab])).toEqual({ shown: true, bottom: 84 });
  // the screens that used to lose it: at the bottom edge, clear of the home indicator
  for (const s of [['series', '[id]'], ['book', '[id]'], ['people', '[id]'], ['people'], ['more', '[kind]'], ['requests']])
    expect(place(s)).toEqual({ shown: true, bottom: 24 });
  expect(place(['series', '[id]'], { insetBottom: 0 })).toEqual({ shown: true, bottom: 16 });
});

test('it steps aside where it would repeat or cover what the screen is for', () => {
  expect(place(['book', 'listen', '[id]'])).toEqual({ shown: false }); // the player itself
  expect(place(['login'])).toEqual({ shown: false });
  // a phone's Library with its search bar out: the bar draws it above its field (1.15.0 moved the search there)
  expect(place(['(tabs)', 'library'], { searching: true })).toEqual({ shown: false });
  expect(place(['(tabs)', 'library'], { searching: true, wide: true, tabBarSpace: 0 })).toEqual({ shown: true, bottom: 16 });
});

test('in a reader it comes and goes with the bars, above the bottom one', () => {
  for (const reader of [
    ['read', '[id]'],
    ['book', 'read', '[id]'],
  ]) {
    expect(place(reader, { bars: { shown: true, bottom: 76 } })).toEqual({ shown: true, bottom: 84 });
    expect(place(reader, { bars: { shown: false, bottom: 76 } })).toEqual({ shown: false });
  }
});

test('on a wide screen it is a card in the corner', () => {
  expect(place(['(tabs)', 'library'], { wide: true, tabBarSpace: 0 })).toEqual({ shown: true, bottom: 16 });
  expect(place(['series', '[id]'], { wide: true })).toEqual({ shown: true, bottom: 16 });
});
