import { describe, expect, it } from 'vitest';

import { BEAT, beatCurve } from '@/shared/lib/beat';
import { IOS_THRESHOLD, iosPull, markTop, PEEK_AT, peeks, WEB_THRESHOLD, webMove, webPull } from './pull';

describe('pull to refresh', () => {
  it('pulled too far, the spirit peeks: only well past far enough, and reachable in the browser (1.31.0)', () => {
    expect(peeks(1)).toBe(false);
    expect(peeks(PEEK_AT - 0.01)).toBe(false);
    expect(peeks(1.5)).toBe(false); // 1.32.0: a long pull is not enough any more
    expect(peeks(PEEK_AT)).toBe(true);
    expect(peeks(webPull(WEB_THRESHOLD * 4))).toBe(false);
    expect(peeks(webPull(WEB_THRESHOLD * 5))).toBe(true); // the browser holds the pull at a little past PEEK_AT
    expect(peeks(iosPull(-IOS_THRESHOLD * 2.5))).toBe(true);
  });

  it('counts half of the finger in the browser, and is far enough at the threshold', () => {
    expect(webPull(0)).toBe(0);
    expect(webPull(-20)).toBe(0);
    expect(webPull(WEB_THRESHOLD)).toBe(0.5);
    expect(webPull(WEB_THRESHOLD * 2)).toBe(1);
    expect(webPull(1000)).toBeLessThan(2.8); // held at a little past PEEK_AT
  });

  it('tells a pull from a scroll and from a swipe along a row of covers', () => {
    expect(webMove(0, 30, false)).toBe('pull');
    expect(webMove(40, 30, false)).toBe('stop'); // sideways first: the row of covers
    expect(webMove(40, 30, true)).toBe('pull'); // a pull may wander
    expect(webMove(0, -5, true)).toBe('stop'); // up: scrolling
    expect(webMove(0, 0, true)).toBe('rest');
  });

  it('reads the pull from how far an iPhone list is past its top', () => {
    expect(iosPull(10)).toBe(0);
    expect(iosPull(0)).toBe(0);
    expect(iosPull(-IOS_THRESHOLD)).toBe(1);
    expect(iosPull(-IOS_THRESHOLD, 20)).toBeLessThan(1);
  });

  it('puts the sign under the status bar only where the list starts behind it', () => {
    expect(markTop(47, 0)).toBe(47); // Home, Library, Calendar: the list starts at the top of the screen
    expect(markTop(47, 103)).toBe(0); // a page with a bar of its own above the list
  });
});

describe('the Loader beat', () => {
  it('starts low, rises to full and back, and ends where it began', () => {
    for (const delay of [0, 150, 300]) {
      const { inputRange, outputRange } = beatCurve(delay);
      expect(inputRange[0]).toBe(0);
      expect(inputRange[inputRange.length - 1]).toBe(1);
      expect(outputRange[0]).toBeCloseTo(0.25);
      expect(outputRange[outputRange.length - 1]).toBeCloseTo(0.25);
      expect(Math.max(...outputRange)).toBeCloseTo(1);
      expect(inputRange[outputRange.indexOf(Math.max(...outputRange))]).toBeCloseTo((delay + 300) / BEAT);
      // in order, so interpolate can use it
      expect([...inputRange].sort((a, b) => a - b)).toEqual(inputRange);
    }
  });
});
