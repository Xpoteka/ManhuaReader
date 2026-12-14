import { describe, expect, it, vi } from 'vitest';

import { hapticFor } from './haptics';

vi.mock('expo-haptics', () => ({
  AndroidHaptics: { Toggle_On: 'toggle-on', Toggle_Off: 'toggle-off', Reject: 'reject', Confirm: 'confirm' },
  ImpactFeedbackStyle: { Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));

describe('hapticFor', () => {
  it('on and off feel different, so the hand knows which way a switch went', () => {
    for (const os of ['ios', 'android']) expect(hapticFor(os, 'on')).not.toEqual(hapticFor(os, 'off'));
  });

  it('uses Android’s own toggle and reject haptics', () => {
    expect(hapticFor('android', 'on')).toEqual({ kind: 'android', type: 'toggle-on' });
    expect(hapticFor('android', 'off')).toEqual({ kind: 'android', type: 'toggle-off' });
    expect(hapticFor('android', 'failed')).toEqual({ kind: 'android', type: 'reject' });
  });

  it('on iOS: a success double tap for on, one medium tap for off, the error buzz when it failed', () => {
    expect(hapticFor('ios', 'on')).toEqual({ kind: 'notification', type: 'success' });
    expect(hapticFor('ios', 'off')).toEqual({ kind: 'impact', style: 'medium' });
    expect(hapticFor('ios', 'failed')).toEqual({ kind: 'notification', type: 'error' });
  });

  it('a breakthrough is one heavy thud (1.31.0)', () => {
    expect(hapticFor('ios', 'breakthrough')).toEqual({ kind: 'impact', style: 'heavy' });
    expect(hapticFor('android', 'breakthrough')).toEqual({ kind: 'android', type: 'confirm' });
  });

  it('nothing on the web', () => {
    expect(hapticFor('web', 'on')).toBeNull();
    expect(hapticFor('web', 'breakthrough')).toBeNull();
  });
});
