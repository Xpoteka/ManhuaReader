import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { useState } from 'react';
import { View } from 'react-native';
import { expect, fn, userEvent } from 'storybook/test';

import { FilterChip, Segmented } from './segmented';

const OPTIONS = [
  { value: 'mine', label: 'My library' },
  { value: 'server', label: 'Everything' },
] as const;

const meta = {
  title: 'Molecules/Segmented',
  component: Segmented<'mine' | 'server'>,
  args: { value: 'mine', options: [...OPTIONS], onChange: fn(), label: 'Scope' },
} satisfies Meta<typeof Segmented<'mine' | 'server'>>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Small: Story = { args: { size: 'sm' } };

export const Switches: Story = {
  render: function Render(args) {
    const [value, setValue] = useState<'mine' | 'server'>('mine');
    return (
      <Segmented
        {...args}
        value={value}
        onChange={(v) => {
          setValue(v);
          args.onChange(v);
        }}
      />
    );
  },
  play: async ({ canvas, args }) => {
    await userEvent.click(canvas.getByText('Everything'));
    await expect(args.onChange).toHaveBeenCalledWith('server');
  },
};

export const Chips: Story = {
  render: () => (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <FilterChip label="Unread" active onPress={() => {}} />
      <FilterChip label="Manhua" onPress={() => {}} />
      <FilterChip label="Genres" icon="sort-down" onPress={() => {}} />
    </View>
  ),
};
