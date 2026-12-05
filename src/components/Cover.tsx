/** A series cover from ManhuaScraper (or the offline copy), with a placeholder while it loads. */
import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View, ViewStyle } from 'react-native';

import { offlineCover } from '@/lib/offline';
import { useSession } from '@/lib/session';
import { radius, useColors } from '@/lib/theme';

import { Icon } from './ui';

export function Cover({ seriesId, style }: { seriesId: number; style?: ViewStyle }) {
  const c = useColors();
  const { client } = useSession();
  const [failed, setFailed] = useState(false);
  const local = offlineCover(seriesId);
  const path = `/api/reader/series/${seriesId}/cover`;
  const uri = local ?? (client ? client.imageUrl(path) : null);
  return (
    <View style={[styles.box, { backgroundColor: c.cardAlt }, style]}>
      {uri && !failed ? (
        <Image
          source={{ uri, cacheKey: local ?? `${client?.server}${path}` }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={150}
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Icon name="book-open-page-variant-outline" size={32} color={c.muted} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { aspectRatio: 2 / 3, borderRadius: radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
