import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { useState } from 'react';
import { View } from 'react-native';
import { expect, fn, userEvent } from 'storybook/test';

import { AutoSaveCard } from './AutoSave';
import { DEFAULT_AUTO_SAVE } from '../model/autoSave';

const meta = {
  title: 'Organisms/AutoSave',
  component: AutoSaveCard,
  args: { value: DEFAULT_AUTO_SAVE, used: 42_000_000, whole: 0, tidyUp: false, onChange: fn() },
  render: function Render(args) {
    const [value, setValue] = useState(args.value);
    return (
      <View style={{ width: 390, padding: 16 }}>
        <AutoSaveCard
          {...args}
          value={value}
          onChange={(patch) => {
            setValue((v) => ({ ...v, ...patch }));
            args.onChange(patch);
          }}
        />
      </View>
    );
  },
} satisfies Meta<typeof AutoSaveCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const NextChapters: Story = {};

/** Smart downloads for five series, from before 1.49.0. */
export const CarriedOver: Story = { args: { value: { autoSave: 'all', autoSaveMb: 0, autoSaveSeries: 5, wifiOnlySync: true }, whole: 2 } };

export const Off: Story = {
  args: { value: { ...DEFAULT_AUTO_SAVE, autoSave: 'off' } },
  play: async ({ canvas, args }) => {
    await expect(canvas.queryByText('Storage limit')).toBeNull();
    await userEvent.click(canvas.getByRole('tab', { name: 'All unread' }));
    await expect(args.onChange).toHaveBeenCalledWith({ autoSave: 'all', autoSaveSeries: 0, autoSaveMb: 2000 });
    await expect(canvas.getByRole('tab', { name: '2 GB' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(canvas.getByRole('tab', { name: 'Off' }));
  },
};
