import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { expect, waitFor } from 'storybook/test';

import { RefreshMark, type RefreshMarkHandle } from './RefreshMark';

/** The pull sign held at a length, as a finger would hold it. */
function Held({ amount, peek }: { amount: number; peek: boolean }) {
  const mark = useRef<RefreshMarkHandle>(null);
  useEffect(() => {
    mark.current?.pull(amount);
  }, [amount]);
  return (
    <View style={{ height: 160, overflow: 'hidden' }}>
      <RefreshMark ref={mark} refreshing={false} peek={peek} />
    </View>
  );
}

const meta = {
  title: 'Organisms/PullTooFar',
  component: Held,
  args: { amount: 2.6, peek: true },
  // the spirit sways for as long as the finger holds on
  parameters: { visual: false },
} satisfies Meta<typeof Held>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Home pulled well past far enough: the ink spirit comes down on its thread. */
export const TooFar: Story = {
  play: async ({ canvas }) => {
    await waitFor(() => expect(canvas.getByTestId('peek')).toBeVisible());
    await expect(canvas.getByTestId('pull-ready')).toBeVisible();
  },
};

/** Far enough to load again, not too far: no spirit yet. */
export const FarEnough: Story = {
  args: { amount: 2 }, // 1.32.0: a long pull, still short of too far
  play: async ({ canvas }) => {
    await waitFor(() => expect(canvas.getByTestId('pull-ready')).toBeVisible());
    await expect(canvas.queryByTestId('peek')).toBeNull();
  },
};

/** Other pages: however far, only the sign. */
export const NotHome: Story = {
  args: { peek: false },
  play: async ({ canvas }) => {
    await waitFor(() => expect(canvas.getByTestId('pull-ready')).toBeVisible());
    await expect(canvas.queryByTestId('peek')).toBeNull();
  },
};
