/**
 * A picture from the server (1.13.0): a cover, a poster, somebody's portrait. It fills its parent, which
 * draws what shows without it (a blank cover, initials).
 *
 * - It loads the copy that fits: `width` says how wide it is shown, and a list row asks for the small copy
 *   the server keeps, not the poster (pictures.ts). While a bigger copy loads, the smallest shows.
 * - A picture that fails is tried once more a moment later (the server may be fetching it that very
 *   moment); only then `onGone` tells the parent there is none. A new address (a new sign-in's picture
 *   token, another picture) starts afresh: before 1.13.0 one failure left a picture blank for as long as
 *   its row lived.
 * - Kept in memory and on the device, and shown at once when it is there.
 */
import { Image } from 'expo-image';
import { memo, useEffect, useRef, useState } from 'react';
import { PixelRatio, StyleSheet } from 'react-native';

import { pickSize } from '@/lib/pictures';
import { useSession } from '@/lib/session';

const RETRY_MS = 1_500;
const TRANSITION = { duration: 150, skipOnCacheHit: 'all' } as const;

export const Picture = memo(function Picture({
  path,
  local,
  width,
  priority,
  onGone,
}: {
  /** The picture's API path ("/api/series/3/art/poster?v=..."). */
  path: string;
  /** A copy on this device (an offline cover), used instead. */
  local?: string | null;
  /** How wide it is shown, in points: the smallest copy that is sharp there is loaded. Without it: the picture itself. */
  width?: number;
  priority?: 'low' | 'normal' | 'high';
  /** It could not be loaded, twice. */
  onGone?: () => void;
}) {
  const { client } = useSession();
  const pick = local ? { size: null, first: null } : pickSize(path, width, PixelRatio.get());
  const source = local ? { uri: local, cacheKey: local } : client ? client.picture(path, pick.size) : null;
  const first = !local && client && pick.first ? client.picture(path, pick.first) : null;
  const uri = source?.uri ?? '';
  // failures of this very address: another one (a new token, another picture) starts at none
  const [fails, setFails] = useState<{ uri: string; n: number }>({ uri, n: 0 });
  const n = fails.uri === uri ? fails.n : 0;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gone = useRef(onGone);
  useEffect(() => {
    gone.current = onGone;
  });
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  if (!source || n >= 2) return null;
  return (
    <Image
      // the second try asks again under another address (a failed address may be remembered as failed)
      source={n ? { uri: `${uri}${uri.includes('?') ? '&' : '?'}again=1`, cacheKey: source.cacheKey } : source}
      placeholder={first}
      placeholderContentFit="cover"
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      cachePolicy="memory-disk"
      priority={priority}
      transition={TRANSITION}
      accessibilityIgnoresInvertColors
      onError={() => {
        if (n === 0) {
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setFails({ uri, n: 1 }), RETRY_MS);
        } else {
          setFails({ uri, n: 2 });
          gone.current?.();
        }
      }}
    />
  );
});
