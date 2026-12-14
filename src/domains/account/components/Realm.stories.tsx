import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { expect } from 'storybook/test';

import type { ReadingStats } from '../model/types';
import { RealmView } from './Realm';

const stats = (changes: Partial<ReadingStats> = {}): ReadingStats => ({
  chapters_read: 312,
  series_finished: 3,
  longest_sitting: { minutes: 130, chapters: 34 },
  reading_since: '2025-03-02T19:20:00Z',
  ...changes,
});

const meta = {
  title: 'Organisms/Realm',
  component: RealmView,
  args: { stats: stats() },
} satisfies Meta<typeof RealmView>;
export default meta;
type Story = StoryObj<typeof meta>;

/** 312 chapters: Qi Condensation, a little past half way to Foundation Establishment. */
export const QiCondensation: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByTestId('realm-name')).toHaveTextContent('Qi Condensation');
    await expect(canvas.getByText('Realm 2 of 6')).toBeVisible();
    await expect(canvas.getByTestId('realm-next')).toHaveTextContent('188 chapters to Foundation Establishment');
    await expect(canvas.getByText('34 chapters in 2 h 10 min')).toBeVisible();
  },
};

/** A new account: a Mortal, nothing read yet. */
export const Mortal: Story = {
  args: { stats: stats({ chapters_read: 0, series_finished: 0, longest_sitting: { minutes: 0, chapters: 0 }, reading_since: null }) },
  play: async ({ canvas }) => {
    await expect(canvas.getByTestId('realm-name')).toHaveTextContent('Mortal');
    await expect(canvas.getByTestId('realm-next')).toHaveTextContent('100 chapters to Qi Condensation');
    await expect(canvas.getByText('Not yet')).toBeVisible();
  },
};

/** The top realm: every aura, nothing left above. */
export const ImmortalAscension: Story = {
  args: { stats: stats({ chapters_read: 15_204, series_finished: 61, longest_sitting: { minutes: 412, chapters: 118 } }) },
  play: async ({ canvas }) => {
    await expect(canvas.getByTestId('realm-name')).toHaveTextContent('Immortal Ascension');
    await expect(canvas.getByTestId('realm-next')).toHaveTextContent('The peak. Nothing above but the sky.');
  },
};

/** A new realm reached since this device last looked: the burst, the stamp, the spirit waving. */
export const Breakthrough: Story = {
  args: { stats: stats({ chapters_read: 1_502 }), celebrate: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByTestId('breakthrough')).toHaveTextContent('Breakthrough!');
    await expect(canvas.getByTestId('realm-name')).toHaveTextContent('Core Formation');
    await new Promise((ok) => setTimeout(ok, 1000)); // the burst is over: a still picture
  },
};

export const Night: Story = { ...QiCondensation, globals: { theme: 'dark' } };
