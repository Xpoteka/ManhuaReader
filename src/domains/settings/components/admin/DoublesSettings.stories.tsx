import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';
import { expect, fn, userEvent } from 'storybook/test';

import { DoubleGroup } from './DoublesSettings';

const series = { cover: '', poster: null, type: 'Manhwa', year: 2020, added_at: '2026-12-01T00:00:00Z' };
const meta = {
  title: 'Organisms/DoubleSeries',
  component: DoubleGroup,
  args: {
    cover: false,
    busy: false,
    onMerge: fn(),
    onApart: fn(),
    group: {
      keep: 1,
      reasons: [{ kind: 'site', site: 'AniList', id: '5' }, { kind: 'title' }],
      series: [
        { ...series, id: 1, title: 'Tower of Tests', folder: '/library/Tower of Tests', chapters: 120, first: 1, last: 120, readers: 2 },
        { ...series, id: 2, title: 'Tower of Tests (Official)', folder: '/library/Tower of Tests (Official)', chapters: 98, first: 1, last: 98, readers: 0 },
      ],
    },
  },
  decorators: [
    (Story) => (
      <View style={{ width: 390, padding: 16 }}>
        <Story />
      </View>
    ),
  ],
} satisfies Meta<typeof DoubleGroup>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Suggested: Story = {
  play: async ({ canvas, args }) => {
    await expect(canvas.getByText('Why: the same page on AniList and the same title.')).toBeVisible();
    await expect(canvas.getByTestId('double-keep-1')).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(canvas.getByTestId('double-keep-2'));
    await userEvent.click(canvas.getByTestId('double-merge-1'));
    await expect(args.onMerge).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }));
  },
};
export const Busy: Story = { args: { busy: true } };
