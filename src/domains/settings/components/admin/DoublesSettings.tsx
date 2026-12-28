/**
 * Double series (1.50.0): one title in two folders shows as two series. The server lists what looks double and
 * why; an admin says which one stays, or that they are not the same. No file changes, and it can be undone.
 */
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { SettingRow, SettingsCard } from '../SettingsCard';
import { Cover } from '@/domains/series/components/Cover';
import type { DoubleReason, DoublesAnswer, DoubleSeries } from '@/domains/library/model/types';
import { andList, t, tn } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';
import { cn } from '@/shared/lib/utils';
import { invalidate } from '@/shared/api/cache';
import { useSession } from '@/shared/session/session';
import { Icon } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';
import { Button } from '@/shared/ui/molecules/button';
import { useConfirm } from '@/shared/ui/organisms/sheet/Sheet';
import { type Note, NoteText } from './NoteText';

/** Groups on the page at first. */
const FIRST = 10;

export function reasonText(r: DoubleReason): string {
  if (r.kind === 'site') return t('the same page on {site}', { site: r.site });
  return r.kind === 'title' ? t('the same title') : t('“{title}” is another title of one of them', { title: r.title });
}

function aboutLine(s: DoubleSeries): string {
  const span = s.first !== null && s.last !== null && s.first !== s.last ? t('{a} to {b}', { a: s.first, b: s.last }) : null;
  const parts = [span ? `${tn('{n} chapters', s.chapters)} (${span})` : tn('{n} chapters', s.chapters)];
  if (s.readers) parts.push(tn('{n} readers', s.readers));
  return parts.join(', ');
}

type Group = DoublesAnswer['groups'][number];

/** One group: its series, the one that stays marked, and what to do. */
export function DoubleGroup({ group, busy, onMerge, onApart, cover = true }: { group: Group; busy: boolean; onMerge: (keep: DoubleSeries) => void; onApart: () => void; cover?: boolean }) {
  useLanguageStamp(); // its texts follow the language
  const [picked, setPicked] = useState(group.keep);
  const keep = group.series.find((s) => s.id === picked) ?? group.series[0];
  return (
    <View testID={`double-${group.keep}`} className="gap-2 border-b-hairline border-border py-3">
      <Text variant="caption" className="text-muted-foreground">
        {t('Why: {reasons}.', { reasons: andList(group.reasons.map(reasonText)) })}
      </Text>
      <View role="radiogroup" accessibilityLabel={t('Which one stays')} className="gap-1">
        {group.series.map((s) => {
          const on = s.id === keep.id;
          return (
            <Pressable
              key={s.id}
              testID={`double-keep-${s.id}`}
              role="radio"
              aria-checked={on}
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${s.title}, ${aboutLine(s)}, ${s.folder ?? ''}`}
              onPress={() => setPicked(s.id)}
              className={cn('flex-row items-center gap-3 rounded-md border-hairline p-2', on ? 'border-keyline bg-accent' : 'border-transparent')}>
              {cover ? <Cover seriesId={s.id} poster={s.poster} style={{ width: 40 }} small /> : null}
              <View className="min-w-0 flex-1 gap-0.5">
                <Text variant="ui-strong">{s.title}</Text>
                <Text variant="caption" className="text-muted-foreground">
                  {aboutLine(s)}
                </Text>
                {s.folder ? (
                  <Text variant="caption" className="text-muted-foreground">
                    {s.folder}
                  </Text>
                ) : null}
              </View>
              <View className="w-16 items-end">{on ? <Icon name="check" size={16} className="text-foreground" /> : null}</View>
            </Pressable>
          );
        })}
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Button testID={`double-merge-${group.keep}`} title={t('Merge into the marked one')} size="sm" variant="secondary" disabled={busy} onPress={() => onMerge(keep)} />
        <Button testID={`double-apart-${group.keep}`} title={t('Not the same')} size="sm" variant="ghost" disabled={busy} onPress={onApart} />
      </View>
    </View>
  );
}

export function DoublesSettings() {
  useLanguageStamp(); // its texts follow the language
  const { client, handleError } = useSession();
  const [answer, setAnswer] = useState<DoublesAnswer | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(FIRST);
  const [ask, dialog] = useConfirm();

  useEffect(() => {
    let live = true;
    client
      ?.doubles()
      .then((a) => live && setAnswer(a))
      // (a server before 1.50.0 has no such page)
      .catch((e: { status?: number }) => live && e.status !== 404 && setNote({ text: handleError(e), error: true }));
    return () => {
      live = false;
    };
  }, [client, handleError]);

  if (!answer) return note ? <NoteText note={note} testID="doubles-message" /> : null;

  async function run(work: () => Promise<DoublesAnswer>, done: string) {
    setBusy(true);
    setNote(null);
    try {
      setAnswer(await work());
      invalidate(client!); // every list has one series less, or more
      setNote({ text: done, error: false });
    } catch (e) {
      setNote({ text: handleError(e), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function merge(g: Group, keep: DoubleSeries) {
    const others = g.series.filter((s) => s.id !== keep.id);
    const ok = await ask({
      title: t('Merge into {title}?', { title: keep.title }),
      text: t('Its chapters, and everyone’s places, ratings and saved chapters, go to this one. No file is moved or deleted, and you can undo it here.'),
      ok: t('Merge'),
    });
    if (!ok) return;
    await run(async () => {
      let last: DoublesAnswer | null = null;
      for (const s of others) last = await client!.mergeSeries(s.id, keep.id);
      return last!;
    }, t('Merged.'));
  }

  const { groups, merged } = answer;
  return (
    <SettingsCard
      testID="doubles"
      title={t('Double series')}
      description={
        groups.length
          ? tn('{n} titles look like they are here more than once. Merge them, or say they are not the same.', groups.length)
          : t('No title looks like it is here more than once.')
      }>
      {groups.slice(0, limit).map((g) => (
        <DoubleGroup
          key={g.series.map((s) => s.id).join('-')}
          group={g}
          busy={busy}
          onMerge={(keep) => void merge(g, keep)}
          onApart={() => void run(() => client!.keepApart(g.series.map((s) => s.id)), t('Not suggested again.'))}
        />
      ))}
      {groups.length > limit ? (
        <View className="flex-row pt-2">
          <Button testID="doubles-more" title={t('Show more')} variant="ghost" size="sm" onPress={() => setLimit(limit + 20)} />
        </View>
      ) : null}
      {merged.map((m, i) => (
        <SettingRow key={m.series_id} title={t('{title} is part of {into}', { title: m.title, into: m.into_title ?? '' })} description={m.folder ?? undefined} last={i === merged.length - 1}>
          <Button testID={`double-undo-${m.series_id}`} title={t('Undo')} variant="outline" size="sm" disabled={busy} onPress={() => void run(() => client!.unmergeSeries(m.series_id), t('Two series again.'))} />
        </SettingRow>
      ))}
      <NoteText note={note} testID="doubles-message" />
      {dialog}
    </SettingsCard>
  );
}
