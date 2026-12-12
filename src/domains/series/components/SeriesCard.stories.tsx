import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { View } from 'react-native';
import { expect, fn, userEvent, waitFor } from 'storybook/test';

import { series, update, withSession } from '../../../../.storybook/fixtures';
import { Bookmark, ContinueCard, SeriesTile, UpdateRow } from './SeriesCard';

const meta = {
  title: 'Organisms/SeriesTile',
  component: SeriesTile,
  decorators: [withSession],
  args: { s: series(1), width: 120 },
} satisfies Meta<typeof SeriesTile>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Waits for the cover picture, so the screenshot has it. */
const coversLoaded = async (root: HTMLElement) =>
  waitFor(() => {
    const imgs = [...root.querySelectorAll('img')];
    if (!imgs.length || !imgs.every((i) => i.complete && i.naturalWidth > 0)) throw new Error('covers still loading');
  });

export const InMyLibrary: Story = {
  play: async ({ canvas, canvasElement }) => {
    await coversLoaded(canvasElement);
    await expect(canvas.getByText('3')).toBeVisible(); // the unread Stamp
  },
};

export const Shelf: Story = {
  render: () => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      <SeriesTile s={series(1)} width={110} />
      <SeriesTile s={series(2, { unread: 0, read: 120 })} width={110} />
      <SeriesTile s={series(3, { adult: true, read: 0, unread: 12 })} width={110} />
      <SeriesTile s={series(4, { in_library: false, unread: 0, read: 0 })} width={110} onToggleLibrary={() => {}} showEmptySeal />
      <SeriesTile s={series(5)} width={110} saved={4} />
      <SeriesTile s={series(6, { title: 'A title long enough to need two lines and then some more' })} width={110} />
    </View>
  ),
  play: async ({ canvasElement }) => coversLoaded(canvasElement),
};

export const AddsToLibrary: Story = {
  args: { s: series(4, { in_library: false }), onToggleLibrary: fn(), showEmptySeal: true },
  play: async ({ canvas, args, canvasElement }) => {
    await coversLoaded(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: /Add .* to my library/ }));
    await expect(args.onToggleLibrary).toHaveBeenCalledWith(args.s);
  },
};

export const Continue: Story = {
  render: () => (
    <View style={{ gap: 12 }}>
      <ContinueCard s={series(1)} width={360} />
      <ContinueCard s={series(2, { next: null, unread: 0, read: 120 })} width={360} />
    </View>
  ),
  play: async ({ canvas, canvasElement }) => {
    await coversLoaded(canvasElement);
    await expect(canvas.getByText(/page 7 of 20/)).toBeVisible();
  },
};

export const BookmarkCard: Story = {
  render: () => (
    <View style={{ width: 360 }}>
      <Bookmark s={series(2)} label="Continue Chapter 41" meta="page 7 of 20" href="/read/2041" />
    </View>
  ),
  play: async ({ canvasElement }) => coversLoaded(canvasElement),
};

export const Updates: Story = {
  render: () => (
    <View>
      <UpdateRow u={update(1)} showDay />
      <UpdateRow u={update(3, { title: null, label: 'Chapter 12' })} />
      <UpdateRow u={update(5, { progress: { page: 19, pages: 20, completed: true, updated_at: null } })} />
    </View>
  ),
  play: async ({ canvasElement }) => coversLoaded(canvasElement),
};
