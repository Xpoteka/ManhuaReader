import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { expect, fn, userEvent } from 'storybook/test';

import { Input } from './input';

const meta = {
  title: 'Molecules/Input',
  component: Input,
  args: { label: 'Server address', placeholder: 'http://nas:8788', onChangeText: fn() },
} satisfies Meta<typeof Input>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithIcon: Story = { args: { icon: 'search', label: undefined, placeholder: 'Search the library' } };
export const WithError: Story = { args: { value: 'nas', error: 'That address does not answer.' } };

export const Typing: Story = {
  play: async ({ canvas, args }) => {
    await userEvent.type(canvas.getByPlaceholderText('http://nas:8788'), 'http://nas');
    await expect(args.onChangeText).toHaveBeenLastCalledWith('http://nas');
  },
};
