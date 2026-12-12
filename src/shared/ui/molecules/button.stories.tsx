import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';
import { expect, fn, userEvent } from 'storybook/test';

import { Button } from './button';

const meta = {
  title: 'Atoms/Button',
  component: Button,
  args: { title: 'Read', onPress: fn() },
} satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Read' }));
    await expect(args.onPress).toHaveBeenCalledTimes(1);
  },
};

export const Variants: Story = {
  render: (args) => (
    <View style={{ gap: 8, alignItems: 'flex-start' }}>
      {(['default', 'read', 'destructive', 'outline', 'secondary', 'ghost', 'link'] as const).map((v) => (
        <Button key={v} {...args} variant={v} title={v} />
      ))}
    </View>
  ),
};

export const WithIcon: Story = { args: { icon: 'book', title: 'Continue' } };
export const Busy: Story = { args: { busy: true } };
export const Disabled: Story = {
  args: { disabled: true },
  play: async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button'), { pointerEventsCheck: 0 });
    await expect(args.onPress).not.toHaveBeenCalled();
  },
};
