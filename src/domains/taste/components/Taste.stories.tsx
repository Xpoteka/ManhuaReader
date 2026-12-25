import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { withSession } from '../../../../.storybook/fixtures';
import type { Taste, TasteSource, TasteTrait } from '../model/types';
import { TasteView } from './Taste';

const TITLES = ['', 'The Ninth Floor', 'Spring of the Mountain Sect', 'A Quiet Library', 'Return of the Seal Keeper', 'Night Market Chef', 'Paper Cranes'];
// (dates with their year, so the pictures stay the same)
const from = (id: number, weight: number, over: Partial<TasteSource> = {}): TasteSource => ({
  domain: 'series',
  id,
  title: TITLES[id],
  weight,
  read: 12,
  last_at: '2025-03-02T12:00:00Z',
  rating: null,
  saved: true,
  dropped: false,
  kind: null,
  cover: `/api/series/${id}/cover`,
  ...over,
});
const trait = (label: string, weight: number, recent: boolean, ...sources: TasteSource[]): TasteTrait => ({
  key: `g:${label.toLowerCase()}`,
  label,
  weight,
  recent,
  from: sources,
});

const TASTE: Taste = {
  mood: { key: 'epic', label: 'Epic' },
  moods: [
    { key: 'epic', label: 'Epic', share: 0.88 },
    { key: 'dark', label: 'Dark', share: 0.44 },
    { key: 'thrilling', label: 'Thrilling', share: 0.29 },
    { key: 'light', label: 'Light', share: 0.12 },
    { key: 'cozy', label: 'Cozy', share: 0.12 },
  ],
  likes: [
    trait('Revenge', 1, true, from(1, 1, { rating: 90 }), from(4, 0.88, { rating: 80 }), from(2, 0.76)),
    trait('Fantasy', 0.94, true, from(1, 1), from(4, 0.87), from(2, 0.76)),
    trait('Action', 0.81, true, from(1, 1), from(2, 0.76)),
    trait('Cultivation', 0.8, true, from(2, 1)),
    trait('Regression', 0.72, true, from(4, 1), from(1, 0.74)),
    trait('Martial Arts', 0.67, true, from(2, 1)),
    trait('Adventure', 0.58, true, from(1, 1)),
    trait('Dungeon', 0.53, false, from(1, 1)),
    trait('Drama', 0.47, true, from(4, 1), from(6, 0.47)),
    trait('Cooking', 0.39, false, from(5, 1)),
  ],
  against: [
    trait('School Life', -0.11, false, from(6, -1, { dropped: true, rating: 20 })),
    trait('Harem', -0.08, false, from(6, -1, { dropped: true, rating: 20 })),
  ],
  people: [
    { name: 'Shen Yulan', titles: ['The Ninth Floor', 'Spring of the Mountain Sect'], person: null },
    { name: 'Han Seojun', titles: ['Return of the Seal Keeper'], person: null },
    { name: 'Mori Aoi', titles: ['Night Market Chef'], person: null },
  ],
};

const meta = {
  title: 'Organisms/Taste',
  component: TasteView,
  decorators: [
    withSession,
    (Story) => (
      <SafeAreaInsetsContext.Provider value={{ top: 0, right: 0, bottom: 0, left: 0 }}>
        <Story />
      </SafeAreaInsetsContext.Provider>
    ),
  ],
  args: { taste: TASTE },
} satisfies Meta<typeof TasteView>;
export default meta;
type Story = StoryObj<typeof meta>;

const coversLoaded = async (root: HTMLElement) =>
  waitFor(() => {
    const imgs = [...root.querySelectorAll('img')];
    if (!imgs.length || !imgs.every((i) => i.complete && i.naturalWidth > 0)) throw new Error('covers still loading');
  });

/** Ten genres as a comic page: the more one counts, the bigger its panel. */
export const Page: Story = {
  play: async ({ canvas, canvasElement }) => {
    await coversLoaded(canvasElement);
    const area = (id: string) => {
      const b = canvas.getByTestId(id).getBoundingClientRect();
      return b.width * b.height;
    };
    await expect(area('taste-g:revenge')).toBeGreaterThan(area('taste-g:cooking') * 2);
    await expect(canvas.getByTestId('taste-against')).toHaveTextContent('School Life');
  },
};

export const Night: Story = { ...Page, globals: { theme: 'dark' } };

/** A tap on a panel: the series it comes from. */
export const Why: Story = {
  parameters: { visual: false }, // the sheet lies outside the story's picture
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('taste-g:revenge'));
    const row = await screen.findByTestId('taste-source-series-1');
    await expect(row).toHaveTextContent('Last read 2 Mar 2025, rated 9 of 10');
  },
};

/** What counts against says so. */
export const WhyNot: Story = {
  parameters: { visual: false },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByTestId('taste-g:harem'));
    await expect(await screen.findByText('Discover shows you less of this.')).toBeInTheDocument();
    await expect(screen.getByTestId('taste-source-series-6')).toHaveTextContent('Dropped, rated 2 of 10, counts against');
  },
};

/** One series read: one or two panels, a short page. */
export const JustStarted: Story = {
  args: { taste: { mood: null, moods: [], likes: [TASTE.likes[0], TASTE.likes[7]], against: [], people: [] } },
  play: async ({ canvasElement }) => coversLoaded(canvasElement),
};

/** Nothing read yet. */
export const Nothing: Story = {
  args: { taste: { mood: null, moods: [], likes: [], against: [], people: [] } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Nothing to show yet')).toBeVisible();
  },
};
