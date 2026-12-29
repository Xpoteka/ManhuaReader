import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';

import { FormatMark } from './FormatMark';

const meta = {
  title: 'Molecules/FormatMark',
  component: FormatMark,
  args: { format: 'ebook' },
} satisfies Meta<typeof FormatMark>;
export default meta;
type Story = StoryObj<typeof meta>;

export const All: Story = {
  render: () => (
    <View style={{ flexDirection: 'row', gap: 12, padding: 16 }}>
      <FormatMark format="comics" />
      <FormatMark format="ebook" />
      <FormatMark format="audiobook" />
    </View>
  ),
};
