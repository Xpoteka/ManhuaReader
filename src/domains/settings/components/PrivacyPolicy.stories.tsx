import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { expect } from 'storybook/test';

import { PrivacyPolicy } from './PrivacyPolicy';

const meta = {
  title: 'Organisms/PrivacyPolicy',
  component: PrivacyPolicy,
} satisfies Meta<typeof PrivacyPolicy>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Settings › Privacy: every subject a card, the sites the server talks to named. */
export const Policy: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Kept on your ManhuaReader server')).toBeVisible();
    await expect(canvas.getByText(/AniList, MangaUpdates and MangaDex/)).toBeVisible();
    await expect(canvas.getByText('Removing it')).toBeVisible();
  },
};

/** The same in Night. */
export const PolicyNight: Story = { globals: { theme: 'dark' } };
