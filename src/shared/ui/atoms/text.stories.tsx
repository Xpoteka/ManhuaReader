import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';

import { Text, type TextVariant } from './text';

const VARIANTS: TextVariant[] = [
  'display',
  'title-xl',
  'title',
  'heading',
  'subheading',
  'body',
  'ui',
  'ui-strong',
  'muted',
  'caption',
  'caption-strong',
  'stamp',
  'nombre',
];

const meta = { title: 'Atoms/Text', component: Text, args: { children: 'Solo Leveling' } } satisfies Meta<typeof Text>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Body: Story = {};

export const Scale: Story = {
  render: () => (
    <View style={{ gap: 4 }}>
      {VARIANTS.map((v) => (
        <Text key={v} variant={v}>
          {v} Глава 12
        </Text>
      ))}
    </View>
  ),
};

export const Night: Story = { ...Scale, globals: { theme: 'dark' } };
