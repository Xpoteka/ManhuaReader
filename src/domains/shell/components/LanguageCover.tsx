/**
 * The cover over the app while it changes language (1.24.1): it fades in, the screens are drawn again in the
 * new language under it, and it fades out. Without it the rebuild shows as a stutter.
 */
import { useEffect, useState } from 'react';
import { Animated, StyleSheet } from 'react-native';

import { useLanguage } from '@/shared/i18n/language';
import { useColors } from '@/shared/lib/theme';

const IN_MS = 140;
const OUT_MS = 220;

export function LanguageCover() {
  const { cover, covered, uncovered } = useLanguage();
  const c = useColors();
  const [opacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (cover === 'in') {
      Animated.timing(opacity, { toValue: 1, duration: IN_MS, useNativeDriver: true }).start(({ finished }) => finished && covered());
    } else if (cover === 'out') {
      Animated.timing(opacity, { toValue: 0, duration: OUT_MS, useNativeDriver: true }).start(({ finished }) => finished && uncovered());
    }
  }, [cover, opacity, covered, uncovered]);

  if (cover === 'off') return null;
  return <Animated.View testID="language-cover" pointerEvents="auto" style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, opacity, zIndex: 1000 }]} />;
}
