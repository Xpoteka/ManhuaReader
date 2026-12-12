import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { expect, fn, userEvent } from 'storybook/test';

import { Button } from '@/shared/ui/molecules/button';
import { Empty, ErrorView, Loading } from './states';

const meta = {
  title: 'Organisms/States',
  component: Empty,
  args: { title: 'Nothing here yet', text: 'Series you add show up on your shelf.', symbol: 'silence' },
} satisfies Meta<typeof Empty>;
export default meta;
type Story = StoryObj<typeof meta>;

export const EmptyShelf: Story = {};
export const EmptyWithAction: Story = { args: { children: <Button title="Browse the library" /> } };
export const EmptyNight: Story = { globals: { theme: 'dark' } };

const retry = fn();

export const Failed: Story = {
  render: () => <ErrorView message="The server did not answer." onRetry={retry} />,
  play: async ({ canvas }) => {
    retry.mockClear();
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }));
    await expect(retry).toHaveBeenCalledTimes(1);
  },
};

export const Opening: Story = { render: () => <Loading />, parameters: { visual: false } };
