import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { useState } from 'react';
import { View } from 'react-native';
import { expect, fn, userEvent } from 'storybook/test';

import { Seal, SealMark } from './seal';

const meta = {
  title: 'Atoms/Seal',
  component: Seal,
  args: { inLibrary: false, onToggle: fn(), label: 'Add to My library' },
} satisfies Meta<typeof Seal>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};
export const Stamped: Story = { args: { inLibrary: true, label: 'Remove from My library' } };
export const Pending: Story = { args: { pending: true }, parameters: { visual: false } };

export const Stamps: Story = {
  render: function Render(args) {
    const [inLibrary, setIn] = useState(false);
    return (
      <Seal
        {...args}
        inLibrary={inLibrary}
        label={inLibrary ? 'Remove from My library' : 'Add to My library'}
        onToggle={() => {
          setIn(!inLibrary);
          args.onToggle();
        }}
      />
    );
  },
  play: async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Add to My library' }));
    await expect(args.onToggle).toHaveBeenCalledTimes(1);
    await expect(canvas.getByRole('button', { name: 'Remove from My library' })).toBeVisible();
  },
};

export const Marks: Story = {
  render: () => (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      <SealMark />
      <SealMark flat />
      <SealMark size={56} />
    </View>
  ),
};
