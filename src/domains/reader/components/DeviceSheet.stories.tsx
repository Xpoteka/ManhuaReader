import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { expect, fn, userEvent, waitFor } from 'storybook/test';

import { withSession } from '../../../../.storybook/fixtures';
import { groupBySeries, type OfflineIndex } from '../model/offline-types';
import { SavedList } from './DeviceSheet';

/** 300 series with 10 chapters each. */
const index: OfflineIndex = Object.fromEntries(
  Array.from({ length: 3000 }, (_, i) => {
    const seriesId = Math.floor(i / 10) + 1;
    const seriesTitle = `Series ${String(seriesId).padStart(3, '0')}`;
    return [String(i + 1), { chapterId: i + 1, seriesId, seriesTitle, label: `Chapter ${i % 10}`, number: i % 10, pages: 20, bytes: 9_000_000, at: 0, version: '1' }];
  }),
);

const meta = {
  title: 'Organisms/SavedList',
  component: SavedList,
  decorators: [withSession],
  parameters: { visual: false },
  args: { groups: groupBySeries(index), onOpen: fn(), onRemove: fn() },
} satisfies Meta<typeof SavedList>;
export default meta;
type Story = StoryObj<typeof meta>;

/** With thousands of chapters saved only the rows near the ones in view are drawn, and the rest come as it scrolls. */
export const ThousandsOfChapters: Story = {
  play: async ({ canvas, args }) => {
    const rows = () => canvas.getAllByTestId(/^remove-series-/);
    await expect(rows().length).toBeLessThan(30);
    await userEvent.click(canvas.getByTestId('remove-series-1'));
    await expect(args.onRemove).toHaveBeenCalledWith(expect.objectContaining({ seriesId: 1 }));
    canvas.getByTestId('saved-series').scrollTop = 81 * 200;
    await waitFor(() => expect(canvas.getByText('Series 201')).toBeVisible());
    await expect(rows().length).toBeLessThan(40);
  },
};
