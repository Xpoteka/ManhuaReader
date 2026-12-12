import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';

import { Icon, type IconName } from './icon';
import icons from './icons.json';
import { Text } from './text';

const NAMES = Object.keys(icons) as IconName[];

const meta = { title: 'Atoms/Icon', component: Icon, args: { name: 'library', size: 24 } } satisfies Meta<typeof Icon>;
export default meta;
type Story = StoryObj<typeof meta>;

export const One: Story = {};

/** Every icon the app has: a new one shows up here, a changed one fails the screenshot. */
export const All: Story = {
  render: () => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      {NAMES.map((name) => (
        <View key={name} style={{ width: 64, alignItems: 'center', gap: 4 }}>
          <Icon name={name} size={24} className="text-foreground" />
          <Text variant="caption" numberOfLines={1}>
            {name}
          </Text>
        </View>
      ))}
    </View>
  ),
};
