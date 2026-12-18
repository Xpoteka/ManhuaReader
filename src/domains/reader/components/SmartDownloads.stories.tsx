import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { expect, fn, userEvent } from 'storybook/test';

import { SmartDownloads } from './SmartDownloads';

const meta = {
  title: 'Organisms/SmartDownloads',
  component: SmartDownloads,
  args: { value: 0, onChange: fn() },
} satisfies Meta<typeof SmartDownloads>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Off: Story = {
  play: async ({ canvas, args }) => {
    await expect(canvas.getByRole('tab', { name: 'Off' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(canvas.getByRole('tab', { name: '5' }));
    await expect(args.onChange).toHaveBeenCalledWith(5);
  },
};

export const FiveSeries: Story = {
  args: { value: 5 },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('On Wi-Fi, every unread chapter of the 5 series you read last is saved.')).toBeVisible();
    await expect(canvas.getByRole('tab', { name: '5' })).toHaveAttribute('aria-selected', 'true');
  },
};
