import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';

import { DotRow, Tone, ToneFade } from './tone';

const meta = { title: 'Atoms/Tone', component: Tone, args: { color: '#cbc7bc', level: 2, style: { width: 160, height: 80 } } } satisfies Meta<typeof Tone>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Levels: Story = {
  render: (args) => (
    <View style={{ gap: 12 }}>
      <Tone {...args} level={1} />
      <Tone {...args} level={2} />
      <Tone {...args} level={3} />
      <DotRow color="#918c82" style={{ width: 160, height: 6 }} />
      <ToneFade color="#cbc7bc" style={{ width: 160, height: 40 }} />
    </View>
  ),
};
