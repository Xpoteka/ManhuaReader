import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';
import { expect } from 'storybook/test';

import { Stamp, UnreadDot } from './stamp';

const meta = { title: 'Atoms/Stamp', component: Stamp, args: { count: 3 } } satisfies Meta<typeof Stamp>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText('3')).toBeVisible();
  },
};

export const Sizes: Story = {
  render: () => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Stamp count={2} size="sm" />
      <Stamp count={12} />
      <Stamp count={128} size="lg" />
      <UnreadDot />
    </View>
  ),
};
