// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { Activity } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ArrivingImage, QUICK_MS } from './Arriving';

const { values } = vi.hoisted(() => ({ values: [] as { v: number }[] }));
vi.mock('react-native', () => {
  class Value {
    v: number;
    constructor(v: number) {
      this.v = v;
      values.push(this);
    }
    setValue(v: number) {
      this.v = v;
    }
  }
  return {
    StyleSheet: { absoluteFill: {} },
    Animated: { Value, View: ({ children }: { children: React.ReactNode }) => children, timing: (x: Value, o: { toValue: number }) => ({ start: () => x.setValue(o.toValue) }) },
  };
});

const { shown } = vi.hoisted(() => ({ shown: { load: () => {} } }));
vi.mock('expo-image', () => ({
  Image: ({ onLoad }: { onLoad: () => void }) => {
    shown.load = onLoad;
    return null;
  },
}));
const load = () => shown.load();
const picture = (of: string) => <ArrivingImage of={of} source={{ uri: of }} />;
const opacity = () => values[values.length - 1].v;
const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('a picture that is quick never fades; a slow one comes in when it is there', async () => {
  const view = render(picture('a'));
  await wait(20);
  act(() => load());
  await wait(QUICK_MS * 2);
  expect(opacity()).toBe(1);

  view.rerender(picture('b'));
  await wait(QUICK_MS + 1);
  expect(opacity()).toBe(0);
  act(() => load());
  expect(opacity()).toBe(1);
});

it('a picture that is there stays there when its tab was left and comes back', async () => {
  const tab = (mode: 'visible' | 'hidden') => <Activity mode={mode}>{picture('a')}</Activity>;
  const view = render(tab('visible'));
  act(() => load());
  view.rerender(tab('hidden'));
  view.rerender(tab('visible'));
  await wait(QUICK_MS * 2);
  expect(opacity()).toBe(1);
});
