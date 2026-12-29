/**
 * A picture from the server (1.13.0): a cover, a poster, somebody's portrait. It fills its parent, which
 * draws what shows without it (a blank cover, initials).
 *
 * - It loads the copy that fits: `width` says how wide it is shown, and a list row asks for the small copy
 *   the server keeps, not the poster (pictures.ts). One request a picture; only a big one that leads a page
 *   (`preview`: a portrait) shows the smallest copy while it loads. In a row of forty faces a second
 *   request each cost more than it gave.
 * - A picture that fails is tried once more a moment later (the server may be fetching it that very
 *   moment); only then `onGone` tells the parent there is none. A new address (a new sign-in's picture
 *   token, another picture) starts afresh: before 1.13.0 one failure left a picture blank for as long as
 *   its row lived.
 * - Kept in memory and on the device, and shown at once when it is there.
 */
import { Image } from 'expo-image';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PixelRatio, Platform, StyleSheet } from 'react-native';

import type { Client } from '@/shared/api/client';
import { lite } from '@/shared/lib/connection';
import { ArrivingImage } from './Arriving';
import { pickSize } from '@/shared/lib/pictures';
import { useSession } from '@/shared/session/session';

const RETRY_MS = 1_500;

/**
 * For what draws a Picture: whether this picture could not be loaded (so it shows what stands in for it:
 * a blank cover, initials), and what to give the Picture as `onGone`. Another picture gets its own try,
 * and so does the same one after a new sign-in or a new picture token (a picture asked for a moment
 * before the token was there failed, and stayed blank for good before 1.13.0).
 */
export function useGone(path: string | null | undefined): [gone: boolean, onGone: () => void] {
  const { client } = useSession();
  const [gone, setGone] = useState<{ path: string; client: Client | null } | null>(null);
  const onGone = useCallback(() => {
    if (path) setGone({ path, client });
  }, [path, client]);
  return [!!path && gone?.path === path && gone.client === client, onGone];
}

export const Picture = memo(function Picture({
  path,
  local,
  width,
  preview,
  priority,
  onGone,
}: {
  /** The picture's API path ("/api/series/3/art/poster?v=..."). */
  path: string;
  /** A copy on this device (an offline cover), used instead. */
  local?: string | null;
  /** How wide it is shown, in points: the smallest copy that is sharp there is loaded. Without it: the picture itself. */
  width?: number;
  /** Show the smallest copy while this one loads. */
  preview?: boolean;
  priority?: 'low' | 'normal' | 'high';
  /** It could not be loaded, twice. */
  onGone?: () => void;
}) {
  const { client } = useSession();
  // on mobile data or a slow connection (1.25.0) a copy sharp at two pixels a point is enough
  const scale = lite() ? Math.min(PixelRatio.get(), 2) : PixelRatio.get();
  const pick = local ? { size: null, first: null } : pickSize(path, width, scale);
  const source = useMemo(
    () => (local ? { uri: local, cacheKey: local } : client ? client.picture(path, pick.size) : null),
    [local, client, path, pick.size],
  );
  const first = useMemo(
    () => (preview && !local && client && pick.first ? client.picture(path, pick.first) : null),
    [preview, local, client, path, pick.first],
  );
  const uri = source?.uri ?? '';
  // failures of this very address: another one (a new token, another picture) starts at none
  const [fails, setFails] = useState<{ uri: string; n: number }>({ uri, n: 0 });
  const n = fails.uri === uri ? fails.n : 0;
  const effectiveSource = useMemo(
    () => (source && n ? { uri: `${uri}${uri.includes('?') ? '&' : '?'}again=1`, cacheKey: source.cacheKey } : source),
    [source, n, uri],
  );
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
  if (!effectiveSource || n >= 2) return null;
  const image = {
    // the second try asks again under another address (a failed address may be remembered as failed)
    source: effectiveSource,
    style: StyleSheet.absoluteFill,
    contentFit: 'cover',
    cachePolicy: 'memory-disk',
    recyclingKey: uri,
    decodeFormat: Platform.OS === 'android' ? 'rgb' : undefined,
    priority,
    accessibilityIgnoresInvertColors: true,
    onError: () => {
      if (n === 0) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setFails({ uri, n: 1 }), RETRY_MS);
      } else {
        setFails({ uri, n: 2 });
        gone.current?.();
      }
    },
  } as const;
  // with a small copy in front there is always something to see
  return first ? <Image {...image} placeholder={first} placeholderContentFit="cover" /> : <ArrivingImage {...image} of={uri} placeholder={null} />;
});
