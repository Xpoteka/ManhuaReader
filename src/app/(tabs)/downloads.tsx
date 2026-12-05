import { Link } from 'expo-router';
import { CloudOff, Download, HardDrive, Trash2, X } from 'lucide-react-native';
import { Platform, Pressable, ScrollView, View } from 'react-native';

import { Cover } from '@/components/Cover';
import { PageHeader } from '@/components/PageHeader';
import { Empty } from '@/components/states';
import { Button, IconButton } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Progress } from '@/components/ui/misc';
import { Text } from '@/components/ui/text';
import { confirm } from '@/lib/confirm';
import { useDownloads } from '@/lib/downloads';
import { formatBytes, groupBySeries } from '@/lib/offline-types';
import { cn } from '@/lib/utils';

export default function Downloads() {
  const { supported, index, queue, active, error, remove, cancelAll } = useDownloads();
  const groups = groupBySeries(index);
  const total = groups.reduce((n, g) => n + g.bytes, 0);

  if (!supported) {
    return (
      <View className="flex-1 bg-background px-5">
        <PageHeader title="Downloads" />
        <Empty icon={CloudOff} title="Downloads are in the apps" text="Offline reading is available in the Android and iOS apps." />
      </View>
    );
  }

  async function confirmRemove(ids: number[], what: string) {
    if (await confirm('Remove download?', `${what} will no longer be readable offline.`, 'Remove')) await remove(ids);
  }

  return (
    <ScrollView className="flex-1 bg-background" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, gap: 14, maxWidth: 900, width: '100%', alignSelf: 'center' }}>
      <PageHeader
        title="Downloads"
        description={groups.length ? `${Object.keys(index).length} chapters · ${formatBytes(total)} on this device` : 'Chapters kept on this device for offline reading.'}
        className="pb-0"
      />
      {active || queue.length ? (
        <Card className="gap-3 py-4">
          <View className="flex-row items-center justify-between px-5">
            <View className="flex-row items-center gap-2">
              <Icon as={Download} size={16} className="text-primary" />
              <Text className="font-semibold">Downloading</Text>
            </View>
            <Button title="Cancel all" variant="outline" size="sm" onPress={cancelAll} />
          </View>
          {active ? (
            <View className="gap-2 px-5">
              <Text numberOfLines={1} className="text-sm">
                {active.seriesTitle} · {active.label}
              </Text>
              <Progress value={active.total ? active.done / active.total : 0} />
              <Text className="text-xs text-muted-foreground">
                {active.done} / {active.total || '…'} pages{queue.length > 1 ? ` · ${queue.length - 1} more waiting` : ''}
              </Text>
            </View>
          ) : null}
        </Card>
      ) : null}
      {error ? <Text className="text-sm text-destructive">{error}</Text> : null}

      {groups.length === 0 ? (
        <Empty icon={HardDrive} title="No offline chapters" text="Open a series and pick Download from a chapter’s menu to read it without a connection." />
      ) : (
        groups.map((g) => (
          <Card key={g.seriesId} className="gap-0 py-0">
            <View className="flex-row items-center gap-3 border-b border-border px-4 py-3">
              <Cover seriesId={g.seriesId} style={{ width: 40 }} className="rounded-md" />
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="font-semibold">
                  {g.seriesTitle}
                </Text>
                <Text className="text-xs text-muted-foreground">
                  {g.chapters.length} chapters · {formatBytes(g.bytes)}
                </Text>
              </View>
              <IconButton icon={Trash2} label={`Remove ${g.seriesTitle}`} iconClassName="text-destructive" onPress={() => confirmRemove(g.chapters.map((x) => x.chapterId), g.seriesTitle)} />
            </View>
            {g.chapters.map((ch, i) => (
              <View key={ch.chapterId} className={cn('flex-row items-center pl-4 pr-1.5', i < g.chapters.length - 1 && 'border-b border-border/60')}>
                <Link href={`/read/${ch.chapterId}`} asChild>
                  <Pressable className={cn('flex-1 py-2.5', Platform.select({ web: 'cursor-pointer' }))}>
                    <Text className="text-sm font-medium">{ch.label}</Text>
                    <Text className="text-xs text-muted-foreground">
                      {ch.pages} pages · {formatBytes(ch.bytes)}
                    </Text>
                  </Pressable>
                </Link>
                <IconButton icon={X} iconSize={16} label={`Remove ${ch.label}`} iconClassName="text-muted-foreground" onPress={() => confirmRemove([ch.chapterId], ch.label)} />
              </View>
            ))}
          </Card>
        ))
      )}
    </ScrollView>
  );
}
