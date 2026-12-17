import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { expect } from 'storybook/test';

import { PRIVACY_SECTIONS } from '../model/privacy';
import { PrivacyPolicy } from './PrivacyPolicy';

const meta = {
  title: 'Organisms/PrivacyPolicy',
  component: PrivacyPolicy,
} satisfies Meta<typeof PrivacyPolicy>;
export default meta;
type Story = StoryObj<typeof meta>;

// The whole policy is taller than the screen the pictures are taken on (and the page scrolls in the app),
// so each story shows one screen of it.
const part = (...keys: string[]) => PRIVACY_SECTIONS.filter((s) => keys.includes(s.key));

/** Settings › Privacy, its top: what the server keeps. */
export const Policy: Story = {
  args: { sections: part('server') },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/Nothing goes to the people who make ManhuaReader/)).toBeVisible();
    await expect(canvas.getByText('Kept on your ManhuaReader server')).toBeVisible();
  },
};

/** The same in Night. */
export const PolicyNight: Story = { args: { sections: part('server') }, globals: { theme: 'dark' } };

/** What stays on the device, and what goes to other sites. */
export const DeviceAndSites: Story = {
  args: { sections: part('device', 'sites'), lead: false },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/AniList, MangaUpdates and MangaDex/)).toBeVisible();
  },
};

/** Who can see it, removing it, and questions. */
export const WhoAndRemoving: Story = {
  args: { sections: part('who', 'remove', 'questions'), lead: false },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Removing it')).toBeVisible();
  },
};
