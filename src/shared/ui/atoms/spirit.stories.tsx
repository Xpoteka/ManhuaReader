import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';
import { expect } from 'storybook/test';

import { InkSpirit } from './spirit';

const meta = {
  title: 'Atoms/InkSpirit',
  component: InkSpirit,
  args: { size: 64, label: 'Hello down there' },
} satisfies Meta<typeof InkSpirit>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Still: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'Hello down there' })).toBeVisible();
  },
};

export const Waving: Story = { args: { waving: true } };

export const Sizes: Story = {
  render: () => (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 16 }}>
      <InkSpirit size={24} />
      <InkSpirit size={34} waving />
      <InkSpirit size={64} />
      <InkSpirit size={96} waving />
    </View>
  ),
};

export const Night: Story = { ...Sizes, globals: { theme: 'dark' } };
