import { beforeEach, describe, expect, it, vi } from 'vitest';

import { lite, meter, pageQuality, pagesAhead, resetConnection, sample, setPictureQuality } from './connection';
import { pageVariant, withVariant } from '@/domains/reader/services/pageSource';

vi.mock('expo-network', () => ({
  getNetworkStateAsync: vi.fn(() => Promise.resolve({})),
  addNetworkStateListener: vi.fn(),
  NetworkStateType: { CELLULAR: 'CELLULAR' },
}));

describe('picture quality follows the connection (1.25.0)', () => {
  beforeEach(resetConnection);

  it('stays full on a fast connection and loads more ahead', () => {
    expect(lite()).toBe(false);
    expect(pagesAhead()).toBe(4);
    sample(2_000_000, 400); // 5 MB/s
    expect(lite()).toBe(false);
    expect(pagesAhead()).toBe(6);
  });

  it('goes lite when pages come in slowly, and back only when clearly fast again', () => {
    sample(600_000, 3_000); // 200 kB/s
    expect(lite()).toBe(true);
    expect(pagesAhead()).toBe(2);
    sample(600_000, 1_000); // 600 kB/s: in between, still lite
    expect(lite()).toBe(true);
    for (let i = 0; i < 5; i++) sample(2_000_000, 500);
    expect(lite()).toBe(false);
  });

  it('ignores small pictures, which time the answer more than the connection', () => {
    sample(20_000, 1_000);
    expect(lite()).toBe(false);
  });

  it('the setting overrides it', () => {
    setPictureQuality('saver');
    expect(lite()).toBe(true);
    expect(pageQuality()).toBe('lite');
    setPictureQuality('best');
    sample(600_000, 3_000);
    expect(lite()).toBe(false);
    expect(pageQuality()).toBe('best');
    setPictureQuality('auto');
    expect(pageQuality()).toBe('lite'); // it is slow now
  });

  it('times only pages from the network and cancels leaked entries on error/unmount', () => {
    meter.start('a');
    meter.progress('a', 900_000);
    meter.end('a', 'disk');
    expect(lite()).toBe(false);
    meter.start('errored');
    expect(meter.size()).toBe(1);
    meter.cancel('errored');
    expect(meter.size()).toBe(0);
  });
});

describe('which copy of a page', () => {
  it('a good connection: the copy as wide as shown (with 12% slack and pageWidth cap), in the server steps', () => {
    expect(pageVariant(1600, 390, 3, 'normal')).toBe('w=1080');
    expect(pageVariant(1600, 700, 2, 'normal')).toBe('w=1440');
    expect(pageVariant(800, 390, 3, 'normal')).toBe('w=1080');
    expect(pageVariant(null, 320, 2, 'normal')).toBe('w=720');
  });

  it('best: the scan itself, unless far wider than shown', () => {
    expect(pageVariant(800, 390, 3, 'best')).toBe('');
    expect(pageVariant(null, 390, 3, 'best')).toBe('');
    expect(pageVariant(2400, 390, 2, 'best')).toBe('w=720');
  });

  it('lite: as wide as shown at two pixels a point', () => {
    expect(pageVariant(800, 390, 3, 'lite')).toBe('w=720&lite=1');
    expect(pageVariant(1600, 500, 3, 'lite')).toBe('w=1080&lite=1');
    expect(pageVariant(800, 320, 2, 'lite')).toBe('w=720&lite=1');
  });

  it('adds it to the address', () => {
    expect(withVariant('/api/chapters/1/pages/0?v=x', 'w=720&lite=1')).toBe('/api/chapters/1/pages/0?v=x&w=720&lite=1');
    expect(withVariant('/api/chapters/1/pages/0?v=x', '')).toBe('/api/chapters/1/pages/0?v=x');
  });
});
