import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Client } from '@/shared/api/client';
import { fetchPicturesAhead, forgetAhead } from './aheadPictures';

const { prefetch, slow, platform } = vi.hoisted(() => ({ prefetch: vi.fn(async () => true), slow: { lite: false }, platform: { OS: 'android' } }));
vi.mock('expo-image', () => ({ Image: { prefetch } }));
vi.mock('./connection', () => ({ lite: () => slow.lite }));
vi.mock('react-native', () => ({ Platform: platform, PixelRatio: { get: () => 2 } }));

const client = new Client('http://nas', 'tok');
beforeEach(() => {
  prefetch.mockClear();
  forgetAhead();
  slow.lite = false;
  platform.OS = 'android';
});

describe('covers fetched ahead', () => {
  it('are the ones the list will show, under the same key, once', () => {
    fetchPicturesAhead(client, ['/api/series/1/cover', null, '/api/series/1/cover'], 112);
    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch).toHaveBeenCalledWith([client.picture('/api/series/1/cover', 'm').cacheKey], { cachePolicy: 'disk', headers: { Authorization: 'Bearer tok' } });
    fetchPicturesAhead(client, ['/api/series/1/cover'], 112);
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it('on the web go by the address the picture has there', () => {
    platform.OS = 'web';
    fetchPicturesAhead(client, ['/api/series/1/cover'], 112);
    expect(prefetch).toHaveBeenCalledWith([client.picture('/api/series/1/cover', 'm').uri], 'disk');
  });

  it('cost nothing on mobile data', () => {
    slow.lite = true;
    fetchPicturesAhead(client, ['/api/series/1/cover'], 112);
    expect(prefetch).not.toHaveBeenCalled();
  });
});
