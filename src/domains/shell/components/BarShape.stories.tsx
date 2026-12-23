import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { useEffect, useState } from 'react';
import { Image, View } from 'react-native';
import { useSharedValue, withSpring } from 'react-native-reanimated';
import { expect, fn, userEvent, waitFor } from 'storybook/test';

import { Button } from '@/shared/ui/molecules/button';
import { Text } from '@/shared/ui/atoms/text';
import { TabCorner, TabPlaces } from './AppNav';
import { BarShape, FLOW } from './BarShape';

/** The apps' tab bar over a page of covers, and the search field it turns into. */
function Bar({ start = false, onPlace, onBack }: { start?: boolean; onPlace: (name: string) => void; onBack: () => void }) {
  const [searching, setSearching] = useState(start);
  const grow = useSharedValue(start ? 1 : 0);
  useEffect(() => {
    grow.set(withSpring(searching ? 1 : 0, FLOW));
  }, [searching, grow]);
  return (
    <View className="gap-4">
      <View className="h-[300px] overflow-hidden rounded-xl">
        <View className="flex-row flex-wrap gap-2">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Image key={i} source={{ uri: `/api/series/${i}/cover` }} style={{ width: 118, height: 177 }} />
          ))}
        </View>
        <View className="absolute inset-x-3 bottom-3 items-center">
          <BarShape grow={grow} searching={searching} places={<TabPlaces lit="index" fresh onPress={onPlace} />} corner={<TabCorner name="index" onPress={onBack} />}>
            {searching ? <Text className="absolute left-[50px] top-[17px]">Search titles</Text> : null}
          </BarShape>
        </View>
      </View>
      <Button testID="turn" title="Turn" onPress={() => setSearching((s) => !s)} />
    </View>
  );
}

const meta = {
  title: 'Organisms/BarShape',
  component: Bar,
  // it moves, and the blur differs between machines: no picture to compare
  parameters: { visual: false },
  args: { onPlace: fn(), onBack: fn() },
} satisfies Meta<typeof Bar>;
export default meta;
type Story = StoryObj<typeof meta>;

export const TabBar: Story = {
  play: async ({ canvas, args }) => {
    await userEvent.click(canvas.getByTestId('nav-calendar'));
    await expect(args.onPlace).toHaveBeenCalledWith('calendar');
  },
};

/** The places draw together into one round button, the search takes the rest, and nothing overlaps. */
export const TurnsIntoTheSearch: Story = {
  play: async ({ canvas, args }) => {
    await userEvent.click(canvas.getByTestId('turn'));
    const back = canvas.getByTestId('search-back');
    await waitFor(() => expect(Math.abs(back.getBoundingClientRect().width - 56)).toBeLessThan(3));
    await waitFor(() => expect(getComputedStyle(back.parentElement!).opacity).toBe('1'));
    await userEvent.click(back);
    await expect(args.onBack).toHaveBeenCalled();
  },
};

export const Search: Story = { args: { start: true } };
