// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Client } from '@/shared/api/client';
import type { SeriesCard } from '@/domains/series/model/types';

import { SeriesTile } from './SeriesCard';

const { mockSession, mockImages } = vi.hoisted(() => ({
  mockSession: { client: null as Client | null },
  mockImages: [] as { source: { uri: string; cacheKey?: string } }[],
}));

vi.mock('@/shared/session/session', () => ({ useSession: () => mockSession }));
vi.mock('@/domains/reader/services/offline', () => ({ offlineCover: () => null }));
vi.mock('nativewind', () => ({ colorScheme: { set: () => {} }, cssInterop: () => {} }));
vi.mock('@rn-primitives/slot', () => ({ Text: ({ children }: { children?: React.ReactNode }) => children ?? null }));
vi.mock('react-native-svg', () => ({
  __esModule: true,
  default: () => null,
  Path: () => null,
  Circle: () => null,
  Defs: () => null,
  Pattern: () => null,
  Rect: () => null,
}));
vi.mock('expo-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('expo-image', () => ({
  Image: (props: { source: { uri: string; cacheKey?: string } }) => {
    mockImages.push(props);
    return null;
  },
}));

const sample: SeriesCard = {
  id: 12,
  title: 'Tower of Ink',
  cover: '/api/series/12/cover',
  type: 'manhwa',
  status: 'ongoing',
  year: '2024',
  genres: [],
  adult: false,
  chapters: 20,
  read: 5,
  unread: 15,
  last_read_at: null,
  latest_chapter: null,
  next: null,
  in_library: true,
};

beforeEach(() => {
  mockSession.client = new Client('http://nas', 'tok');
  mockImages.length = 0;
});

describe('SeriesTile cover sizing', () => {
  it('passes tile width to Cover so grid tiles load a shrunk cover instead of the full original', () => {
    render(<SeriesTile s={sample} width={112} />);
    expect(mockImages).toHaveLength(1);
    expect(mockImages[0].source.uri).toMatch(/[?&]size=[sml]\b/);
  });
});
