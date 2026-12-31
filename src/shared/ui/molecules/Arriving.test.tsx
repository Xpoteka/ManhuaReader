// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import type { ImageProps } from 'expo-image';
import { Activity } from 'react';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ARRIVING_TRANSITION, ArrivingImage } from './Arriving';

const { rendered } = vi.hoisted(() => ({ rendered: [] as ImageProps[] }));

vi.mock('expo-image', () => ({
  Image: (props: ImageProps) => {
    rendered.push(props);
    return <img alt="" data-testid="arriving-img" />;
  },
}));

const last = () => rendered[rendered.length - 1];
const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

/** Walks every ancestor of the rendered image and asserts none hides it with opacity 0. */
function expectVisible(container: HTMLElement) {
  const img = container.querySelector('[data-testid="arriving-img"]');
  expect(img).not.toBeNull();
  for (let el: HTMLElement | null = img as HTMLElement; el && el !== container; el = el.parentElement) {
    expect(el.style.opacity).not.toBe('0');
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  rendered.length = 0;
  Platform.OS = 'android';
});

afterEach(() => {
  vi.useRealTimers();
  Platform.OS = 'ios';
});

describe('ArrivingImage', () => {
  it('uses a stable native skipOnCacheHit transition on Android and iOS so props never churn', () => {
    for (const os of ['android', 'ios'] as const) {
      Platform.OS = os;
      rendered.length = 0;
      const view = render(<ArrivingImage of="a" source={{ uri: 'a' }} />);
      const firstTransition = last().transition;
      expect(firstTransition).toBe(ARRIVING_TRANSITION);
      expect(firstTransition).toEqual({ duration: 150, skipOnCacheHit: 'all' });

      view.rerender(<ArrivingImage of="a" source={{ uri: 'a' }} recyclingKey="a" />);
      expect(last().transition).toBe(firstTransition);
      view.unmount();
    }
  });

  it('disables the transition on web where expo-image ignores skipOnCacheHit', () => {
    Platform.OS = 'web';
    render(<ArrivingImage of="a" source={{ uri: 'a' }} />);
    expect(last().transition).toBeNull();
  });

  it('never hides a cover at opacity 0 across React Activity hide/show cycles even if onLoad never re-fires', async () => {
    const tab = (mode: 'visible' | 'hidden') => (
      <Activity mode={mode}>
        <ArrivingImage of="a" source={{ uri: 'a' }} />
      </Activity>
    );
    const view = render(tab('visible'));
    await wait(50);

    // Tab hides before JS receives onLoad; native view finishes loading while hidden and will not re-fire onLoad
    view.rerender(tab('hidden'));
    await wait(250);
    view.rerender(tab('visible'));
    await wait(500);

    expectVisible(view.container);
    expect(last().transition).toBe(ARRIVING_TRANSITION);
  });

  it('never hides a cover at opacity 0 on slow loads or Picture retries with unchanged of', async () => {
    const view = render(<ArrivingImage of="a" source={{ uri: 'a' }} />);
    await wait(500);
    expectVisible(view.container);

    // Picture.tsx retries with ?again=1 while keeping `of` equal to the original uri
    view.rerender(<ArrivingImage of="a" source={{ uri: 'a?again=1' }} />);
    await wait(500);
    expectVisible(view.container);
  });
});
