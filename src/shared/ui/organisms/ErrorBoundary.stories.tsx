import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { expect, fn, userEvent } from 'storybook/test';

import { ErrorBoundary } from './ErrorBoundary';

const retry = fn(async () => {});
const home = fn();

const meta = {
  title: 'Organisms/ErrorBoundary',
  component: ErrorBoundary,
  args: { error: new Error('Cannot read properties of undefined (reading “pages”)'), retry, onHome: home, where: 'story' },
} satisfies Meta<typeof ErrorBoundary>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Crashed: Story = {
  play: async ({ canvas }) => {
    retry.mockClear();
    home.mockClear();
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }));
    await expect(retry).toHaveBeenCalledTimes(1);
    await userEvent.click(canvas.getByRole('button', { name: 'Go home' }));
    await expect(home).toHaveBeenCalledTimes(1);
  },
};

export const CrashedNight: Story = { globals: { theme: 'dark' } };
