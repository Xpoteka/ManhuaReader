import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { expect, fn, userEvent } from 'storybook/test';

import { Obi } from './obi';

const meta = { title: 'Molecules/Obi', component: Obi, args: { label: 'Continue reading', meta: 'Chapter 12', onPress: fn() } } satisfies Meta<typeof Obi>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas, args }) => {
    await userEvent.click(canvas.getByText('Continue reading'));
    await expect(args.onPress).toHaveBeenCalled();
  },
};
export const Quiet: Story = { args: { quiet: true } };
export const WithIcon: Story = { args: { icon: 'play' } };
