import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { expect } from 'storybook/test';

import { Loader } from './loader';

/** It never stands still, so it is tested for what it says, not for a picture. */
const meta = { title: 'Atoms/Loader', component: Loader, parameters: { visual: false } } satisfies Meta<typeof Loader>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText('Loading')).toBeInTheDocument();
  },
};
export const Large: Story = { args: { size: 'lg', label: 'Opening chapter' } };
