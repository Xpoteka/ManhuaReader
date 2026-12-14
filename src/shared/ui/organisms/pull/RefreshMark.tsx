/**
 * The sign of pull to refresh (1.21.0), the same in the browser and in the iPhone and iPad app: a small
 * capsule of the tab bar's translucent paper that comes down from the top edge with the finger. The logo's
 * three dots grow in it one by one as the pull gets longer; when all three are there and turn dark, letting
 * go loads again. While it loads the dots beat (the Loader, on its one clock), then the capsule shrinks away.
 *
 * PullToRefresh feeds it: `pull()` with how far the finger is, `release()` when the finger lets go.
 */
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Animated, Easing, Platform, View } from 'react-native';

import { cn } from '@/shared/lib/utils';

import { Loader } from '@/shared/ui/atoms/loader';
import { peeks } from './pull';
import { Peek } from './Peek';
import { t } from '@/shared/i18n/i18n';

const HEIGHT = 36;
const WIDTH = 64;
/** Where the capsule rests while it loads, under the list's top (or the status bar). */
const REST = 10;
/** The capsule stays at least this long, so the dots beat about once even when the answer is there at once. */
export const MIN_BUSY = 900;
const DOTS = [6, 8, 10] as const;
/** How far into the pull (0 to 1) each dot starts to grow; each takes 0.3. */
const DOT_FROM = [0.12, 0.38, 0.64] as const;

const OUT = { easing: Easing.out(Easing.quad), useNativeDriver: true } as const;

export type RefreshMarkHandle = {
  /** How far the finger has pulled: 0 not at all, 1 far enough to load again (it may go a little past). */
  pull: (amount: number) => void;
  /** The finger let go. True when it was far enough: load again. */
  release: () => boolean;
};

type Phase = 'idle' | 'pull' | 'ready' | 'busy' | 'leaving';

export function RefreshMark({
  ref,
  refreshing,
  top = 0,
  peek = false,
}: {
  ref?: Ref<RefreshMarkHandle>;
  refreshing: boolean;
  top?: number;
  /** Pulled too far, the ink spirit dangles down beside the sign (1.31.0, Home). */
  peek?: boolean;
}) {
  const [amount] = useState(() => new Animated.Value(0));
  const [nod] = useState(() => new Animated.Value(0));
  const [gone] = useState(() => new Animated.Value(0));
  const [phase, setPhase] = useState<Phase>('idle');
  const [peeking, setPeeking] = useState(false);
  const peekOn = useRef(peek);
  useEffect(() => {
    peekOn.current = peek;
  }, [peek]);
  const peekNow = useRef(false);
  // the phase as the touch handlers see it: several moves arrive between two draws
  const live = useRef<{ phase: Phase; since: number }>({ phase: 'idle', since: 0 });

  useImperativeHandle(ref, () => {
    const look = (on: boolean) => {
      if (peekNow.current === on) return;
      peekNow.current = on;
      setPeeking(on);
    };
    const go = (next: Phase) => {
      if (live.current.phase === next) return;
      live.current = { phase: next, since: Date.now() };
      setPhase(next);
    };
    return {
      pull(value) {
        const now = live.current.phase;
        if (now === 'busy' || now === 'leaving') return;
        if (value <= 0) {
          look(false);
          // Normal downward scrolling calls pull(0) on every scroll tick: skip Animated writes when already idle.
          if (now !== 'idle') {
            amount.setValue(0);
            go('idle');
          }
          return;
        }
        amount.setValue(Math.min(value, 1.6));
        // the spirit comes once the pull is long enough, and stays until the finger lets go
        if (peekOn.current && peeks(value)) look(true);
        if (value >= 1 && now !== 'ready') {
          // far enough: the capsule gives a small nod
          nod.setValue(0);
          Animated.sequence([Animated.timing(nod, { toValue: 1, duration: 90, ...OUT }), Animated.timing(nod, { toValue: 0, duration: 160, ...OUT })]).start();
        }
        go(value >= 1 ? 'ready' : 'pull');
      },
      release() {
        look(false);
        const now = live.current.phase;
        if (now === 'ready') {
          go('busy');
          Animated.timing(amount, { toValue: 1, duration: 180, ...OUT }).start();
          return true;
        }
        if (now === 'pull') {
          Animated.timing(amount, { toValue: 0, duration: 180, ...OUT }).start(({ finished }) => {
            if (finished && live.current.phase === 'pull') go('idle');
          });
        }
        return false;
      },
    };
  }, [amount, nod]);

  // loading is over: the capsule stays for the rest of its shortest time, then shrinks away
  useEffect(() => {
    if (refreshing || phase !== 'busy') return;
    let leaving: Animated.CompositeAnimation | null = null;
    const wait = setTimeout(
      () => {
        live.current = { phase: 'leaving', since: Date.now() };
        setPhase('leaving');
        leaving = Animated.timing(gone, { toValue: 1, duration: 200, easing: Easing.in(Easing.quad), useNativeDriver: true });
        leaving.start(() => {
          amount.setValue(0);
          gone.setValue(0);
          live.current = { phase: 'idle', since: Date.now() };
          setPhase('idle');
        });
      },
      Math.max(0, MIN_BUSY - (Date.now() - live.current.since)),
    );
    return () => {
      clearTimeout(wait);
      leaving?.stop();
    };
  }, [refreshing, phase, amount, gone]);

  // with `peek` the sign's frame stays, so the spirit can finish going back up after the capsule is gone
  if (phase === 'idle' && !peek) return null;
  const busy = phase === 'busy' || phase === 'leaving';

  const y = amount.interpolate({ inputRange: [0, 1, 1.6], outputRange: [-HEIGHT, REST, REST + 14], extrapolate: 'clamp' });
  const shown = amount.interpolate({ inputRange: [0, 0.12, 0.5], outputRange: [0, 0, 1], extrapolate: 'clamp' });
  const grown = amount.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1], extrapolate: 'clamp' });
  const opacity = Animated.multiply(shown, gone.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }));
  const scale = Animated.multiply(
    Animated.multiply(grown, nod.interpolate({ inputRange: [0, 1], outputRange: [1, 1.1] })),
    gone.interpolate({ inputRange: [0, 1], outputRange: [1, 0.7] }),
  );
  // the dots stay faint until the pull is long enough
  const ink = amount.interpolate({ inputRange: [0, 0.94, 1], outputRange: [0.35, 0.35, 1], extrapolate: 'clamp' });

  // (the look is on plain Views inside: react-native-web drops the classes of an Animated.View)
  return (
    <View pointerEvents="none" className="absolute inset-x-0 items-center" style={{ top }}>
      {peek ? <Peek shown={peeking} beside={WIDTH / 2 + 14} /> : null}
      {phase === 'idle' ? null : (
        <Animated.View
          testID={busy ? 'refreshing' : phase === 'ready' ? 'pull-ready' : 'pulling'}
          style={{ opacity, transform: [{ translateY: y }, { scale }] }}>
          <View
            className={cn(
              'items-center justify-center rounded-full border-hairline border-border bg-background/90',
              Platform.select({ web: 'backdrop-blur-md' }),
            )}
            style={{ width: WIDTH, height: HEIGHT }}>
            {busy ? (
              <Loader size="md" label={t('Loading again')} />
            ) : (
              <Animated.View style={{ opacity: ink, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                {DOTS.map((size, i) => (
                  <Animated.View
                    key={size}
                    style={{
                      transform: [{ scale: amount.interpolate({ inputRange: [DOT_FROM[i], DOT_FROM[i] + 0.3], outputRange: [0, 1], extrapolate: 'clamp' }) }],
                    }}>
                    <View className="rounded-full bg-foreground" style={{ width: size, height: size }} />
                  </Animated.View>
                ))}
              </Animated.View>
            )}
          </View>
        </Animated.View>
      )}
    </View>
  );
}
