import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';

import { Label, Progress, Separator, Skeleton } from './misc';

const meta = { title: 'Atoms/Progress', component: Progress, args: { value: 0.4 } } satisfies Meta<typeof Progress>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Kinds: Story = {
  render: () => (
    <View style={{ gap: 12 }}>
      <Label>Read 40%</Label>
      <Progress value={0.4} />
      <Progress value={0.75} variant="thin" />
      <View className="bg-foreground p-2">
        <Progress value={0.2} variant="onart" />
      </View>
      <Separator />
      <Skeleton className="h-6 w-40" />
    </View>
  ),
};
