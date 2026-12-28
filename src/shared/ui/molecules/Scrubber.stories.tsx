import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { useState } from 'react';
import { View } from 'react-native';
import { expect, fireEvent, fn } from 'storybook/test';

import { readerColors } from '@/shared/lib/theme';

import { Scrubber } from './Scrubber';

const meta = {
  title: 'Molecules/Scrubber',
  component: Scrubber,
  args: { index: 9, count: 40, label: 'Page', say: (i) => `${i + 1} / 40`, toneColor: readerColors.muted, onSeek: fn(), testID: 'bar' },
  render: function Render(args) {
    const [index, setIndex] = useState(args.index);
    return (
      <View style={{ width: 320, paddingTop: 48 }}>
        <Scrubber
          {...args}
          index={index}
          onSeek={(i) => {
            setIndex(i);
            args.onSeek(i);
          }}
        />
      </View>
    );
  },
} satisfies Meta<typeof Scrubber>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
/** Manga: the first page is on the right. */
export const RightToLeft: Story = { args: { rtl: true } };

const mouse = (el: Element, x: number) => {
  const box = el.getBoundingClientRect();
  return { button: 0, buttons: 1, clientX: box.left + box.width * x, clientY: box.top + 22, bubbles: true };
};

/** The bar learns its width a frame after it is drawn. */
const measured = () => new Promise((done) => setTimeout(done, 100));

/** Held: the page under the finger shows above it, and nothing has jumped yet. */
export const Held: Story = {
  play: async ({ canvas, args }) => {
    const bar = canvas.getByTestId('bar');
    await measured();
    fireEvent.mouseDown(bar, mouse(bar, 0.25));
    fireEvent.mouseMove(bar, mouse(bar, 0.5));
    await expect(await canvas.findByTestId('bar-label')).toHaveTextContent('21 / 40');
    await expect(args.onSeek).not.toHaveBeenCalled();
  },
};

export const DragAndKeys: Story = {
  play: async ({ canvas, args }) => {
    const bar = canvas.getByTestId('bar');
    await measured();
    fireEvent.mouseDown(bar, mouse(bar, 0.25));
    fireEvent.mouseMove(bar, mouse(bar, 1));
    fireEvent.mouseUp(bar, mouse(bar, 1));
    await expect(args.onSeek).toHaveBeenLastCalledWith(39);
    fireEvent.keyDown(bar, { key: 'ArrowLeft' });
    await expect(args.onSeek).toHaveBeenLastCalledWith(38);
    await expect(bar).toHaveAttribute('aria-valuetext', '39 / 40');
  },
};
