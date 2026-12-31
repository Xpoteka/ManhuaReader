import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';
import { expect, waitFor } from 'storybook/test';

import { RETRY_MS } from '../model/pictureRetry';
import { PageImage } from './PageImage';

const meta = {
  title: 'Organisms/PageImage',
  component: PageImage,
  parameters: { visual: false },
  // it asks again by itself first, which takes 12 seconds: here those waits are over at once
  beforeEach: () => {
    const real = globalThis.setTimeout;
    const quick = (fn: () => void, ms?: number, ...rest: unknown[]) => real(fn, (RETRY_MS as readonly (number | undefined)[]).includes(ms) ? 20 : ms, ...rest);
    globalThis.setTimeout = quick as typeof setTimeout;
    return () => {
      globalThis.setTimeout = real;
    };
  },
  args: { itemKey: '1:0', page: 0, src: { uri: '/no-such-picture.png' }, width: 390, height: 600 },
  render: (args) => (
    <View style={{ width: 390, height: 600, backgroundColor: '#000' }}>
      <PageImage {...args} />
    </View>
  ),
} satisfies Meta<typeof PageImage>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A picture that does not arrive after three more tries offers one with a tap. */
export const TapToRetry: Story = {
  play: async ({ canvas, userEvent }) => {
    const button = await canvas.findByTestId('retry-1:0', {}, { timeout: 7_000 }); // not one of the waits above
    await expect(button).toBeVisible();
    await userEvent.click(button);
    await waitFor(() => expect(canvas.queryByTestId('retry-1:0')).toBeNull());
  },
};
