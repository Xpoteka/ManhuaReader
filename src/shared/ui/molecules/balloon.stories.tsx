import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';

import { Balloon } from './balloon';
import { CaptionBox } from './caption-box';
import { Mark } from '@/shared/ui/atoms/mark';
import { MrSymbol } from '@/shared/ui/atoms/symbol';
import type { SymbolName } from '@/shared/ui/atoms/symbol-paths';
import { Text } from '@/shared/ui/atoms/text';

const meta = { title: 'Molecules/Balloon', component: Balloon, args: { children: 'Added to your library.' } } satisfies Meta<typeof Balloon>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithSymbol: Story = { args: { symbol: 'glint', children: 'You are caught up.' } };
export const Toast: Story = { args: { toast: true, tail: 'none', symbol: 'asleep', children: 'Offline: saved chapters only.' } };
export const Night: Story = { ...WithSymbol, globals: { theme: 'dark' } };

const SYMBOLS: SymbolName[] = ['silence', 'flash', 'sweat', 'vein', 'glint', 'asleep'];

/** The six Symbols, the logo and a caption box: the drawn parts of Ink & Seal. */
export const Drawings: Story = {
  render: () => (
    <View style={{ gap: 16 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {SYMBOLS.map((s) => (
          <MrSymbol key={s} name={s} size={48} color="#1a1817" ground="#fbfaf6" />
        ))}
      </View>
      <Mark size={48} />
      <CaptionBox>
        <Text variant="caption-strong">Chapter 12</Text>
      </CaptionBox>
    </View>
  ),
};
