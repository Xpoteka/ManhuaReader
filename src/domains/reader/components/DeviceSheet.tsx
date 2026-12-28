/**
 * "On this device": what is saved for reading without a connection (Android and iOS). A sheet opened from
 * Settings, the Library chip and the saving band, replacing the old Downloads tab. What is saved by itself is
 * picked in Settings, On this device (1.49.0).
 */
import { router } from 'expo-router';
import { createContext, memo, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { FlatList, Pressable, type ScrollViewProps, View } from 'react-native';

import { useDownloads } from '../hooks/downloads';
import { formatBytes, groupBySeries } from '../model/offline-types';
import { autoSaveName } from '@/domains/settings/model/autoSaveName';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { useColors } from '@/shared/lib/theme';

import { Cover } from '@/domains/series/components/Cover';
import { SheetFrame, SheetScroll } from '@/shared/ui/organisms/sheet/Sheet';
import { Empty } from '@/shared/ui/organisms/states';
import { Button, IconButton } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Loader } from '@/shared/ui/atoms/loader';
import { Text } from '@/shared/ui/atoms/text';
import { DotRow } from '@/shared/ui/atoms/tone';
import { t, tn } from '@/shared/i18n/i18n';

const Ctx = createContext<{ open: () => void }>({ open: () => {} });

export function useDeviceSheet() {
  return useContext(Ctx);
}

/** The line under an active save: "12 of 31 pages, 2 more waiting". */
export function savingLine(done: number, total: number, waiting: number): string {
  const pages = total ? t('{done} of {total} pages', { done, total }) : t('Starting');
  return waiting ? t('{pages}, {waiting} more waiting', { pages, waiting }) : pages;
}

/** The progress line of a save: seal on dots. */
export function SaveProgress({ value, className }: { value: number; className?: string }) {
  const c = useColors();
  return (
    <View className={className ?? 'relative h-1 w-full'}>
      <DotRow color={c.toneStrong} cell={4} radius={0.8} />
      <View className="h-full bg-foreground" style={{ width: `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%` }} />
    </View>
  );
}

type SavedSeries = ReturnType<typeof groupBySeries>[number];

/** A row's height: the small cover (40 by 60) with 10 above and below, and the hairline. Fixed, so the list knows its length without drawing it. */
const ROW = 81;
const rowLayout = (_: unknown, index: number) => ({ length: ROW, offset: ROW * index, index });
const rowKey = (g: SavedSeries) => String(g.seriesId);
const sheetScroll = (props: ScrollViewProps) => <SheetScroll {...props} />;

const SavedRow = memo(function SavedRow({ g, onOpen, onRemove }: { g: SavedSeries; onOpen: (seriesId: number) => void; onRemove: (g: SavedSeries) => void }) {
  const onlyRing = g.chapters.length > 0 && g.chapters.every((c) => c.source === 'ring' || c.auto);
  return (
    <Pressable onPress={() => onOpen(g.seriesId)} className="flex-row items-center gap-3 border-b-hairline border-border" style={{ height: ROW }}>
      <Cover seriesId={g.seriesId} style={{ width: 40 }} small />
      <View className="min-w-0 flex-1">
        <Text variant="ui-strong" numberOfLines={1}>
          {g.seriesTitle}
        </Text>
        <Text variant="caption" numberOfLines={1} className="text-muted-foreground">
          {tn('{n} chapters', g.chapters.length)}, {formatBytes(g.bytes)}
          {onlyRing ? ` · ${t('Saved by itself')}` : ''}
        </Text>
      </View>
      <Pressable
        role="button"
        testID={`remove-series-${g.seriesId}`}
        accessibilityLabel={t('Remove {seriesTitle} from this device', { seriesTitle: g.seriesTitle })}
        onPress={() => onRemove(g)}
        className="h-8 flex-row items-center gap-1.5 rounded-md px-3 active:bg-accent">
        <Icon name="trash" size={16} className="text-destructive" />
        <Text variant="ui-strong" className="text-destructive">{t('Remove')}</Text>
      </Pressable>
    </Pressable>
  );
});

/**
 * The saved series. Only the rows in view are drawn (1.42.0): before, the sheet waited for every one of them
 * before it came up, and drew them all again four times a second while a chapter was being saved.
 */
export const SavedList = memo(function SavedList({ groups, onOpen, onRemove }: { groups: SavedSeries[]; onOpen: (seriesId: number) => void; onRemove: (g: SavedSeries) => void }) {
  return (
    <FlatList
      testID="saved-series"
      data={groups}
      keyExtractor={rowKey}
      getItemLayout={rowLayout}
      renderItem={({ item }) => <SavedRow g={item} onOpen={onOpen} onRemove={onRemove} />}
      renderScrollComponent={sheetScroll}
      initialNumToRender={5}
      maxToRenderPerBatch={5}
      windowSize={5}
      style={{ maxHeight: 320, flexGrow: 0 }}
    />
  );
});

function DeviceSheetBody({ onClose }: { onClose: () => void }) {
  const { index, active, queue, cancelAll, remove } = useDownloads();
  const { prefs } = usePrefs();
  const groups = useMemo(() => groupBySeries(index), [index]);
  const entries = Object.values(index);
  const chapters = entries.length;
  const ringCount = entries.filter((e) => e.source === 'ring' || e.auto).length;
  const bytes = groups.reduce((n, g) => n + g.bytes, 0);
  const waiting = Math.max(0, queue.length - (active ? 1 : 0));
  const onOpen = useCallback(
    (seriesId: number) => {
      onClose();
      router.push(`/series/${seriesId}`);
    },
    [onClose],
  );
  const onRemove = useCallback((g: SavedSeries) => void remove(g.chapters.map((c) => c.chapterId)), [remove]);
  return (
    <View className="gap-2 px-2 pb-1" testID="device-sheet">
      <View className="flex-row items-center gap-3 py-1">
        <View className="flex-1">
          <Text variant="subheading">{t('On this device')}</Text>
          <Text variant="caption" className="text-muted-foreground">
            {chapters
              ? ringCount
                ? t('{chapters}, {size} ({buffered} saved by themselves)', { chapters: tn('{n} chapters', chapters), size: formatBytes(bytes), buffered: ringCount })
                : `${tn('{n} chapters', chapters)}, ${formatBytes(bytes)}`
              : t('Nothing saved yet')}
          </Text>
        </View>
        <IconButton icon="close" label={t('Close')} onPress={onClose} />
      </View>
      {active ? (
        <View className="gap-2 rounded-lg border border-border bg-card p-4">
          <View className="flex-row items-center gap-3">
            <Loader />
            <Text variant="ui-strong" numberOfLines={2} className="flex-1">
              {active.seriesTitle}, {active.label}
            </Text>
            <Button variant="outline" size="sm" title={t('Cancel all')} onPress={cancelAll} testID="cancel-all" />
          </View>
          <SaveProgress value={active.total ? active.done / active.total : 0} />
          <Text variant="caption" className="text-muted-foreground">
            {savingLine(active.done, active.total, waiting)}
          </Text>
        </View>
      ) : null}
      {groups.length === 0 && !active ? (
        <Empty title={t('Nothing saved on this device')} text={t('Save chapters from a series to read them without a connection.')} className="py-6">
          <Button
            variant="outline"
            title={t('Open the library')}
            onPress={() => {
              onClose();
              router.navigate('/library');
            }}
          />
        </Empty>
      ) : (
        <SavedList groups={groups} onOpen={onOpen} onRemove={onRemove} />
      )}
      <View className="flex-row items-center gap-4 pt-2">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text variant="ui-strong">{t('Automatic saving')}</Text>
          <Text variant="caption" className="text-muted-foreground" testID="auto-save-now">
            {autoSaveName(prefs.autoSave)}
          </Text>
        </View>
        <Button
          variant="outline"
          size="sm"
          title={t('Change')}
          testID="auto-save-change"
          onPress={() => {
            onClose();
            router.push('/settings/device');
          }}
        />
      </View>
    </View>
  );
}

export function DeviceSheetProvider({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  const open = useCallback(() => setVisible(true), []);
  const close = useCallback(() => setVisible(false), []);
  const value = useMemo(() => ({ open }), [open]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <SheetFrame visible={visible} onClose={close}>
        {visible ? <DeviceSheetBody onClose={close} /> : null}
      </SheetFrame>
    </Ctx.Provider>
  );
}

/** The band above the tab bar while chapters are being saved: a thin line on top, the Loader, what and how much is left. */
export function SavingBand({ className }: { className?: string }) {
  const { active, queue } = useDownloads();
  const { open } = useDeviceSheet();
  if (!active && !queue.length) return null;
  const waiting = Math.max(0, queue.length - (active ? 1 : 0));
  return (
    <Pressable testID="saving-band" onPress={open} accessibilityLabel={t('Saving chapters, open On this device')} className={className}>
      <SaveProgress value={active?.total ? active.done / active.total : 0} />
      <View className="flex-row items-center gap-3 bg-background px-4 py-2.5">
        <Loader />
        <Text variant="ui-strong" numberOfLines={1} className="flex-1">
          {active ? t('Saving {seriesTitle}, {label}', { seriesTitle: active.seriesTitle, label: active.label }) : t('Waiting to save')}
        </Text>
        <Text variant="caption" className="text-muted-foreground">
          {waiting ? tn('{n} more waiting', waiting) : active?.total ? t('{done} of {total} pages', { done: active.done, total: active.total }) : ''}
        </Text>
      </View>
    </Pressable>
  );
}

export { Ctx as DeviceSheetContext };
