/** A series cover from ManhuaScraper (or the offline copy), with a placeholder while it loads. */
import { Image } from 'expo-image';
import { BookOpen } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View, ViewStyle } from 'react-native';

import { offlineCover } from '@/lib/offline';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

import { Icon } from './ui/icon';

/** The cover to load: the offline copy, else `path` (a poster from the API), else the regular cover. */
export function useCoverUri(seriesId: number, poster?: string | null): { uri: string | null; cacheKey: string | undefined } {
  const { client } = useSession();
  const local = offlineCover(seriesId);
  const path = poster || `/api/reader/series/${seriesId}/cover`;
  return { uri: local ?? (client ? client.imageUrl(path) : null), cacheKey: local ?? `${client?.server}${path}` };
}

export function Cover({
  seriesId,
  poster,
  style,
  className,
}: {
  seriesId: number;
  /** A sharper poster from the API (ManhuaScraper 2.2.0+), used when there is one. */
  poster?: string | null;
  style?: ViewStyle;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const { uri, cacheKey } = useCoverUri(seriesId, poster);
  return (
    <View className={cn('aspect-[2/3] items-center justify-center overflow-hidden rounded-lg bg-muted', className)} style={style}>
      {uri && !failed ? (
        <Image
          source={{ uri, cacheKey }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={200}
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Icon as={BookOpen} size={28} className="text-muted-foreground/60" />
      )}
    </View>
  );
}
