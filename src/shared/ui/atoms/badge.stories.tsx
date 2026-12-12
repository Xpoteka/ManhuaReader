import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';

import { Badge } from './badge';

const meta = { title: 'Atoms/Badge', component: Badge, args: { label: 'Ongoing' } } satisfies Meta<typeof Badge>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Outline: Story = {};

export const Variants: Story = {
  render: () => (
    <View style={{ gap: 8 }}>
      <Badge variant="outline" label="Manhwa" />
      <Badge variant="wash" label="Action" />
      <Badge variant="solid" label="Completed" />
      <Badge variant="success" label="Up to date" />
      <Badge variant="destructive" label="Failed" />
      <View className="self-start bg-foreground p-2">
        <Badge variant="onart" label="Ch. 120" />
      </View>
      <Badge variant="adult" label="18+" />
    </View>
  ),
};
