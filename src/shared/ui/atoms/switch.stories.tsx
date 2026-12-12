import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { useState } from 'react';
import { expect, fn, userEvent } from 'storybook/test';

import { Switch } from './switch';

const meta = { title: 'Atoms/Switch', component: Switch, args: { value: false, label: 'Show 18+', onValueChange: fn() } } satisfies Meta<typeof Switch>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Off: Story = {};
export const On: Story = { args: { value: true } };
export const Disabled: Story = { args: { disabled: true } };

/** Flips when tapped and says so to screen readers. */
export const Toggles: Story = {
  render: function Render(args) {
    const [value, setValue] = useState(false);
    return (
      <Switch
        {...args}
        value={value}
        onValueChange={(v) => {
          setValue(v);
          args.onValueChange(v);
        }}
      />
    );
  },
  play: async ({ canvas, args }) => {
    const sw = canvas.getByRole('switch', { name: 'Show 18+' });
    await userEvent.click(sw);
    await expect(args.onValueChange).toHaveBeenCalledWith(true);
    await expect(sw).toBeChecked();
  },
};
