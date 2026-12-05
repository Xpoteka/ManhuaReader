import { Link } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Cover } from '@/components/Cover';
import { Button, Empty, IconButton, T } from '@/components/ui';
import { confirm } from '@/lib/confirm';
import { useDownloads } from '@/lib/downloads';
import { formatBytes, groupBySeries } from '@/lib/offline-types';
import { radius, useColors } from '@/lib/theme';

export default function Downloads() {
  const c = useColors();
  const { supported, index, queue, active, error, remove, cancelAll } = useDownloads();
  const groups = groupBySeries(index);
  const total = groups.reduce((n, g) => n + g.bytes, 0);

  if (!supported) {
    return <Empty icon="download-off-outline" title="Downloads are in the apps" text="Offline reading is available in the Android and iOS apps." />;
  }

  async function confirmRemove(ids: number[], what: string) {
    if (await confirm('Remove download?', `${what} will no longer be readable offline.`, 'Remove')) await remove(ids);
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 12, maxWidth: 900, width: '100%', alignSelf: 'center' }}>
      {active || queue.length ? (
        <View style={[styles.card, { backgroundColor: c.card }]}>
          <View style={styles.rowBetween}>
            <T bold>Downloading</T>
            <Button title="Cancel all" kind="ghost" onPress={cancelAll} />
          </View>
          {active ? (
            <View style={{ gap: 6 }}>
              <T numberOfLines={1}>
                {active.seriesTitle} · {active.label}
              </T>
              <View style={[styles.bar, { backgroundColor: c.cardAlt }]}>
                <View style={[styles.fill, { backgroundColor: c.accent, width: `${active.total ? (active.done / active.total) * 100 : 0}%` }]} />
              </View>
              <T muted size={13}>
                {active.done} / {active.total || '…'} pages
              </T>
            </View>
          ) : null}
          {queue.length > 1 ? <T muted>{queue.length - 1} more waiting</T> : null}
        </View>
      ) : null}
      {error ? <T style={{ color: c.danger }}>{error}</T> : null}

      {groups.length === 0 ? (
        <Empty icon="download-circle-outline" title="No offline chapters" text="Open a series and tap the download button next to a chapter to read it without a connection." />
      ) : (
        <>
          <T muted>
            {Object.keys(index).length} chapters · {formatBytes(total)}
          </T>
          {groups.map((g) => (
            <View key={g.seriesId} style={[styles.card, { backgroundColor: c.card }]}>
              <View style={[styles.rowBetween, { gap: 10 }]}>
                <Cover seriesId={g.seriesId} style={{ width: 44 }} />
                <View style={{ flex: 1 }}>
                  <T bold numberOfLines={1}>
                    {g.seriesTitle}
                  </T>
                  <T muted size={13}>
                    {g.chapters.length} chapters · {formatBytes(g.bytes)}
                  </T>
                </View>
                <IconButton icon="delete-outline" label={`Remove ${g.seriesTitle}`} onPress={() => confirmRemove(g.chapters.map((x) => x.chapterId), g.seriesTitle)} />
              </View>
              {g.chapters.map((ch) => (
                <View key={ch.chapterId} style={styles.rowBetween}>
                  <Link href={`/read/${ch.chapterId}`} asChild>
                    <Pressable style={{ flex: 1, paddingVertical: 8 }}>
                      <T>{ch.label}</T>
                      <T muted size={12}>
                        {ch.pages} pages · {formatBytes(ch.bytes)}
                      </T>
                    </Pressable>
                  </Link>
                  <IconButton icon="close" size={20} label={`Remove ${ch.label}`} onPress={() => confirmRemove([ch.chapterId], ch.label)} />
                </View>
              ))}
            </View>
          ))}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, padding: 12, gap: 6 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  bar: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6 },
});
