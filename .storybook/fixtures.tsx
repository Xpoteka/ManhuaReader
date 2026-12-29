/**
 * What stories need from the app around a component: a signed-in session whose pictures come from
 * .storybook/public (a few made-up covers), and made-up series, chapters and updates.
 */
import type { Decorator } from '@storybook/react-native-web-vite';
import type { ReactNode } from 'react';

import { Client } from '../src/shared/api/client';
import type { SeriesCard } from '../src/domains/series/model/types';
import type { Update } from '../src/domains/calendar/model/types';
import { PrefsProvider } from '../src/domains/settings/hooks/prefs';
import { ThemeChoiceContext, useThemeChoice } from '../src/shared/lib/themeChoice';
import { SessionContext, type SessionValue } from '../src/shared/session/session';

export const client = new Client('', null);

const session: SessionValue = {
  status: 'signedIn',
  account: { server: '', username: 'reader', role: 'reader' },
  client,
  suggestedServer: '',
  sameOrigin: true,
  signIn: async () => {},
  setup: async () => {},
  signOut: async () => {},
  updateToken: async () => {},
  handleError: (e) => (e instanceof Error ? e.message : String(e)),
};

/** The reader's settings, but in the theme the story asks for (preview.tsx), not the one of the settings. */
function StoryPrefs({ children }: { children: ReactNode }) {
  const theme = useThemeChoice();
  return (
    <PrefsProvider>
      <ThemeChoiceContext.Provider value={theme}>{children}</ThemeChoiceContext.Provider>
    </PrefsProvider>
  );
}

/** Wraps a story in a signed-in session. */
export const withSession: Decorator = (Story) => (
  <SessionContext.Provider value={session}>
    <StoryPrefs><Story /></StoryPrefs>
  </SessionContext.Provider>
);

/** Now, so "Today" stays today whenever the stories run. */
const NOW = new Date().toISOString();

export function series(id: number, over: Partial<SeriesCard> = {}): SeriesCard {
  return {
    id,
    title: ['The Ninth Floor', 'Spring of the Mountain Sect', 'A Quiet Library', 'Return of the Seal Keeper', 'Night Market Chef', 'Paper Cranes'][
      (id - 1) % 6
    ],
    cover: `/api/series/${((id - 1) % 6) + 1}/cover`,
    poster: null,
    type: 'manhwa',
    status: 'Ongoing',
    year: '2024',
    genres: ['Action', 'Fantasy'],
    adult: false,
    chapters: 120,
    read: 40,
    unread: 3,
    last_read_at: NOW,
    latest_chapter: 120,
    added_at: '2026-11-01T10:00:00Z',
    updated_at: NOW,
    next: {
      id: id * 1000 + 41,
      number: 41,
      label: 'Chapter 41',
      title: 'The ninth floor',
      progress: { page: 6, pages: 20, completed: false, updated_at: NOW },
    },
    in_library: true,
    ...over,
  } as SeriesCard;
}

export function update(id: number, over: Partial<Update> = {}): Update {
  const s = series(id);
  return { ...(s.next as Update), series_id: s.id, series_title: s.title, cover: s.cover, downloaded_at: NOW, progress: null, ...over };
}
