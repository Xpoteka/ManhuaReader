/**
 * On a series page: the reader's own rating (out of 10) and what their linked AniList and MyAnimeList
 * say about the series, with a way to pick the right entry when the match is wrong or missing.
 */
import { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, Pressable, View } from 'react-native';

import { SheetFrame, SheetScroll } from '@/shared/ui/organisms/sheet/Sheet';
import { Button } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Input } from '@/shared/ui/molecules/input';
import { Loader } from '@/shared/ui/atoms/loader';
import { Text } from '@/shared/ui/atoms/text';
import type { ListMedia, SeriesListInfo, SeriesLists as Info } from '../model/types';
import { accountName, entryLine, listRef, scoreText, statusLabel } from '../model/lists';
import { useSession } from '@/shared/session/session';
import { cn } from '@/shared/lib/utils';
import { t, tn } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

export function SeriesLists({ seriesId, title, rating: initial }: { seriesId: number; title: string; rating: number | null | undefined }) {
  const { client, handleError } = useSession();
  const [info, setInfo] = useState<Info | null>(null);
  const [rating, setRating] = useState<number | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState<SeriesListInfo | null>(null);

  const load = useCallback(() => {
    client
      ?.seriesLists(seriesId)
      .then((x) => {
        setInfo(x);
        setRating(x.rating);
      })
      .catch(() => setInfo(null));
  }, [client, seriesId]);
  useEffect(load, [load]);

  // A server before 0.9.0 has no ratings: show nothing.
  if (initial === undefined && !info) return null;

  async function rate(points: number | null) {
    const before = rating;
    const score = points === null ? null : points * 10;
    setRating(score);
    setError(null);
    try {
      const r = await client!.rate(seriesId, score);
      setRating(r.rating);
      setTimeout(load, 1500); // the lists get it a moment later
    } catch (e) {
      setRating(before);
      setError(handleError(e));
    }
  }

  const chosen = rating ? Math.round(rating / 10) : 0;
  const linked = (info?.lists ?? []).filter((l) => l.linked);
  /** Sites the reader linked more than one account of: those rows say which account. */
  const several = new Set(linked.filter((l, i) => linked.findIndex((x) => x.service === l.service) !== i).map((l) => l.service));

  return (
    <View className="gap-3" testID="series-lists">
      <View className="gap-1.5">
        <View className="flex-row items-baseline gap-2">
          <Text variant="ui-strong">{t('Your rating')}</Text>
          <Text variant="caption" className="text-muted-foreground" testID="my-rating">
            {rating ? t('{score} out of 10', { score: scoreText(rating) }) : t('Not rated')}
          </Text>
          {rating ? <Button testID="clear-rating" title={t('Clear')} variant="link" size="sm" onPress={() => void rate(null)} /> : null}
        </View>
        <View className="max-w-[440px] flex-row gap-1" role="radiogroup" accessibilityLabel={t('Your rating out of 10')}>
          {Array.from({ length: 10 }, (_x, i) => i + 1).map((n) => {
            const on = n <= chosen;
            return (
              <Pressable
                key={n}
                testID={`rate-${n}`}
                role="radio"
                accessibilityLabel={t('{score} out of 10', { score: n })}
                accessibilityState={{ checked: n === chosen }}
                onPress={() => void rate(n)}
                hitSlop={2}
                className={cn(
                  'h-9 min-w-0 flex-1 items-center justify-center rounded-sm border-rule',
                  on ? 'border-seal bg-seal' : 'border-input bg-card',
                  Platform.select({
                    web: on ? 'hover:opacity-90' : 'hover:bg-accent',
                  }),
                )}>
                <Text variant="nombre" className={on ? 'text-seal-foreground' : 'text-muted-foreground'}>
                  {n}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      {linked.map((l, i) => (
        <View
          key={listRef(l)}
          className="flex-row items-center gap-2"
          testID={linked.findIndex((x) => x.service === l.service) === i ? `series-list-${l.service}` : `series-list-${l.service}-${l.id}`}>
          <View className="min-w-0 flex-1">
            <Text variant="ui-strong">{accountName(l, several.has(l.service))}</Text>
            <Text variant="caption" className="text-muted-foreground" numberOfLines={2}>
              {entryLine(l)}
              {l.title && !l.adult_off && l.matched_by !== 'id' && l.matched_by !== 'sibling' && l.title !== title ? t(', as {title}', { title: l.title }) : ''}
            </Text>
          </View>
          {l.url ? <Button title={t('Open')} icon="external" variant="ghost" size="sm" onPress={() => void Linking.openURL(l.url!)} /> : null}
          {!l.adult_off ? (
            <Button
              testID={`series-list-${l.service}-change`}
              title={l.remote_id ? t('Change') : t('Find')}
              variant="outline"
              size="sm"
              onPress={() => setPicking(l)}
            />
          ) : null}
        </View>
      ))}
      {error ? (
        <Text variant="ui" className="text-destructive">
          {error}
        </Text>
      ) : null}
      {picking ? (
        <PickSheet
          key={listRef(picking)}
          target={picking}
          seriesId={seriesId}
          title={title}
          onClose={() => setPicking(null)}
          onPicked={(x) => {
            setInfo(x);
            setRating(x.rating);
            setPicking(null);
          }}
        />
      ) : null}
    </View>
  );
}

function PickSheet({
  target,
  seriesId,
  title,
  onClose,
  onPicked,
}: {
  target: SeriesListInfo;
  seriesId: number;
  title: string;
  onClose: () => void;
  onPicked: (x: Info) => void;
}) {
  useLanguageStamp(); // its texts follow the language
  const { client, handleError } = useSession();
  const [q, setQ] = useState(title);
  const [results, setResults] = useState<ListMedia[] | null>(null);
  const [busy, setBusy] = useState<number | 'none' | 'search' | null>('search');
  const [error, setError] = useState<string | null>(null);
  const service = listRef(target);

  const search = useCallback(
    async (text: string) => {
      if (!client || !service) return;
      setBusy('search');
      setError(null);
      try {
        setResults(await client.searchList(service, text));
      } catch (e) {
        setError(handleError(e));
      } finally {
        setBusy(null);
      }
    },
    [client, service, handleError],
  );

  // Opened for one site at a time (keyed by it): look up the series' own title first.
  const [first] = useState(title);
  useEffect(() => {
    if (!client || !service) return;
    let live = true;
    client
      .searchList(service, first)
      .then((r) => live && setResults(r))
      .catch((e) => live && setError(handleError(e)))
      .finally(() => live && setBusy(null));
    return () => {
      live = false;
    };
  }, [client, service, first, handleError]);

  async function pick(remoteId: number | null) {
    if (!client || !service) return;
    setBusy(remoteId ?? 'none');
    setError(null);
    try {
      onPicked(await client.matchSeries(seriesId, service, remoteId));
    } catch (e) {
      setError(handleError(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <SheetFrame visible onClose={onClose} testID="pick-list-entry">
      <View className="gap-2 px-2 pb-2">
        <Text variant="caption-strong" className="pt-1 text-muted-foreground">{t('Which one is it on {name}?', { name: target.name })}</Text>
        <Input
          testID="pick-search"
          icon="search"
          value={q}
          onChangeText={setQ}
          onSubmitEditing={() => void search(q)}
          returnKeyType="search"
          autoCorrect={false}
        />
      </View>
      <SheetScroll style={{ maxHeight: 340 }}>
        {busy === 'search' && !results ? (
          <View className="items-center py-6">
            <Loader />
          </View>
        ) : null}
        {results && !results.length ? (
          <Text variant="muted" className="px-3 py-4">{t('Nothing found. Try another title.')}</Text>
        ) : null}
        {(results ?? []).map((m) => (
          <Pressable
            key={m.remote_id}
            testID={`pick-${m.remote_id}`}
            role="button"
            onPress={() => void pick(m.remote_id)}
            className={cn(
              'min-h-12 flex-row items-center gap-3 rounded-md px-3 py-2 active:bg-accent',
              Platform.select({ web: 'hover:bg-accent' }),
              target.remote_id === m.remote_id && 'bg-muted',
            )}>
            <View className="min-w-0 flex-1">
              <Text variant="ui" numberOfLines={1}>
                {m.title}
              </Text>
              <Text variant="caption" className="text-muted-foreground" numberOfLines={1}>
                {[m.format, m.year, m.total_chapters ? tn('{n} chapters', m.total_chapters) : null, m.status ? statusLabel(m.status) : null]
                  .filter(Boolean)
                  .join(', ')}
              </Text>
            </View>
            {busy === m.remote_id ? <Loader /> : target.remote_id === m.remote_id ? <Icon name="check" size={16} /> : null}
          </Pressable>
        ))}
      </SheetScroll>
      <View className="flex-row flex-wrap items-center gap-2 px-2 pt-2">
        <Button
          testID="pick-none"
          title={target.name ? t('Not on {name}', { name: target.name }) : t('Not on this site')}
          variant="ghost"
          size="sm"
          busy={busy === 'none'}
          onPress={() => void pick(null)}
        />
        {error ? (
          <Text variant="ui" className="text-destructive">
            {error}
          </Text>
        ) : null}
      </View>
    </SheetFrame>
  );
}
