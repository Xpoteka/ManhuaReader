/**
 * On a series page: what ManhuaScraper says about it (when connected), and for admins the sheet that
 * fixes which AniList or MangaUpdates entry its details come from, and whether it is 18+.
 */
import { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { SheetFrame, SheetScroll } from '@/shared/ui/organisms/sheet/Sheet';
import { Badge } from '@/shared/ui/atoms/badge';
import { Button } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Input } from '@/shared/ui/molecules/input';
import { Loader } from '@/shared/ui/atoms/loader';
import { Segmented } from '@/shared/ui/molecules/segmented';
import { Text } from '@/shared/ui/atoms/text';
import type { MatchCandidate, SeriesMatch } from '../model/types';
import type { ScraperSeries } from '@/domains/requests/model/types';
import { useSession } from '@/shared/session/session';
import { shortDate } from '@/shared/lib/dates';
import { cn } from '@/shared/lib/utils';
import { t, tn } from '@/shared/i18n/i18n';
import { useLanguageStamp } from '@/shared/i18n/stamp';

/** "2 chapters missing, 1 downloading. Next: chapter 6 around 10 Dec." */
export function scraperText(x: ScraperSeries): string | null {
  const parts: string[] = [];
  if (x.downloading) parts.push(tn('{n} downloading', x.downloading));
  if (x.queued) parts.push(tn('{n} waiting to download', x.queued));
  if (x.missing) parts.push(tn('{n} chapters not found on any site yet', x.missing));
  const f = x.forecast;
  let next: string | null = null;
  if (f?.next_at) {
    const when = shortDate(f.next_at, false);
    if (when)
      next = f.next_chapter
        ? f.next_kind === 'known'
          ? t('Next: chapter {n} on {when}', { n: f.next_chapter, when })
          : t('Next: chapter {n} around {when}', { n: f.next_chapter, when })
        : f.next_kind === 'known'
          ? t('Next on {when}', { when })
          : t('Next around {when}', { when });
  }
  if (f?.overdue_days) next = tn('The next chapter is {n} days late', f.overdue_days);
  if (f?.status === 'hiatus') next = t('On hiatus');
  if (f?.status === 'completed') next = t('Finished');
  const out = [parts.length ? capitalize(parts.join(', ')) : null, next].filter(Boolean).join('. ');
  return out ? (out.endsWith(".") ? out : `${out}.`) : null;
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** One line under the series facts, only when ManhuaScraper is connected and knows this series. */
export function ScraperLine({ seriesId }: { seriesId: number }) {
  const { client, account } = useSession();
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!client) return;
    let live = true;
    client
      .seriesScraper(seriesId)
      .then((r) => live && setText(r.series ? scraperText(r.series) : null))
      .catch(() => live && setText(null)); // older servers, or not connected: nothing to show
    return () => {
      live = false;
    };
  }, [client, seriesId, account?.username]);
  if (!text) return null;
  return (
    <View className="flex-row items-center gap-2" testID="series-scraper">
      <Icon name="download" size={14} className="text-muted-foreground" />
      <Text variant="caption" className="min-w-0 flex-1 text-muted-foreground">
        {text}
      </Text>
    </View>
  );
}

const SITE: Record<MatchCandidate['site'], string> = { anilist: 'AniList', mangaupdates: 'MangaUpdates' };

function matchedText(m: SeriesMatch): string {
  const ids = [
    m.ids.mangaupdates ? 'MangaUpdates' : null,
    m.ids.anilist ? 'AniList' : null,
    m.ids.mal ? 'MyAnimeList' : null,
    m.ids.mangadex ? 'MangaDex' : null,
  ].filter(Boolean);
  if (m.matched_by === 'none' || !ids.length) return m.manual ? t('Set to no match.') : t('No site was sure about this one.');
  const how = m.manual ? 'chosen by an admin' : m.matched_by === 'sidecar' ? t('from manhua.json') : m.matched_by === 'search' ? 'found by its title' : 'found';
  return t('Details from {ids}, {how}.', { ids: ids.join(', '), how });
}

/** Admins: pick the entry this series' details come from, or none; and 18+ by hand. */
export function MatchSheet({ seriesId, title, onClose, onChanged }: { seriesId: number; title: string; onClose: () => void; onChanged: () => void }) {
  useLanguageStamp(); // its texts follow the language
  const { client, handleError } = useSession();
  const [m, setM] = useState<SeriesMatch | null>(null);
  const [q, setQ] = useState(title);
  const [busy, setBusy] = useState<string | null>('search');
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(
    async (text?: string) => {
      if (!client) return;
      setBusy('search');
      setError(null);
      try {
        setM(await client.seriesMatch(seriesId, text));
      } catch (e) {
        setError(handleError(e));
      } finally {
        setBusy(null);
      }
    },
    [client, seriesId, handleError],
  );
  // The first look-up, with the series' own title.
  useEffect(() => {
    if (!client) return;
    let live = true;
    client
      .seriesMatch(seriesId)
      .then((x) => live && setM(x))
      .catch((e) => live && setError(handleError(e)))
      .finally(() => live && setBusy(null));
    return () => {
      live = false;
    };
  }, [client, seriesId, handleError]);

  async function act(key: string, fn: () => Promise<unknown>) {
    if (!client) return;
    setBusy(key);
    setError(null);
    try {
      await fn();
      onChanged();
      await search(q !== title ? q : undefined);
    } catch (e) {
      setError(handleError(e));
    } finally {
      setBusy(null);
    }
  }

  const picked = (c: MatchCandidate) => (c.site === 'anilist' ? m?.ids.anilist === c.id : m?.ids.mangaupdates === c.id);
  const adult = m?.adult_override === null || m?.adult_override === undefined ? 'auto' : m.adult_override ? 'yes' : 'no';

  return (
    <SheetFrame visible onClose={onClose} testID="match-sheet">
      <View className="gap-2 px-2 pb-2">
        <Text variant="caption-strong" className="pt-1 text-muted-foreground">{t('Where do the details of {title} come from?', { title })}</Text>
        {m ? (
          <Text variant="caption" className="text-muted-foreground" testID="match-now">
            {matchedText(m)}
            {m.folder ? t(' Folder: {folder}', { folder: m.folder }) : ''}
          </Text>
        ) : null}
        <Input
          testID="match-search"
          icon="search"
          value={q}
          onChangeText={setQ}
          onSubmitEditing={() => void search(q)}
          returnKeyType="search"
          autoCorrect={false}
        />
      </View>
      <SheetScroll style={{ maxHeight: 320 }}>
        {busy === 'search' && !m ? (
          <View className="items-center py-6">
            <Loader />
          </View>
        ) : null}
        {m && !m.candidates.length ? (
          <Text variant="muted" className="px-3 py-4">{t('Nothing found. Try another title.')}</Text>
        ) : null}
        {(m?.candidates ?? []).map((c) => (
          <Pressable
            key={`${c.site}-${c.id}`}
            testID={`match-${c.site}-${c.id}`}
            role="button"
            onPress={() =>
              void act(`${c.site}-${c.id}`, () => client!.setSeriesMatch(seriesId, c.site === 'anilist' ? { anilist: c.id } : { mangaupdates: c.id }))
            }
            className={cn(
              'min-h-12 flex-row items-center gap-3 rounded-md px-3 py-2 active:bg-accent',
              Platform.select({ web: 'hover:bg-accent' }),
              picked(c) && 'bg-muted',
            )}>
            <View className="min-w-0 flex-1">
              <Text variant="ui" numberOfLines={1}>
                {c.title}
              </Text>
              <Text variant="caption" className="text-muted-foreground" numberOfLines={1}>
                {[SITE[c.site], c.type, c.year, c.adult ? '18+' : null, t('{round}% alike', { round: Math.round(Math.max(0, c.score) * 100) })].filter(Boolean).join(', ')}
              </Text>
            </View>
            {busy === `${c.site}-${c.id}` ? <Loader /> : picked(c) ? <Icon name="check" size={16} /> : null}
          </Pressable>
        ))}
      </SheetScroll>
      <View className="gap-3 px-2 pt-2">
        <View className="flex-row flex-wrap items-center gap-2">
          <Button
            testID="match-none"
            title={t('No match')}
            variant="ghost"
            size="sm"
            busy={busy === 'none'}
            onPress={() => void act('none', () => client!.setSeriesMatch(seriesId, { none: true }))}
          />
          {m?.manual ? (
            <Button
              testID="match-auto"
              title={t('Find it again by itself')}
              variant="ghost"
              size="sm"
              busy={busy === 'auto'}
              onPress={() => void act('auto', () => client!.setSeriesMatch(seriesId, { auto: true }))}
            />
          ) : null}
        </View>
        <View className="flex-row flex-wrap items-center gap-3">
          <Badge variant="adult" label="18+" />
          <Segmented
            label="18+"
            value={adult}
            onChange={(v) => void act('adult', () => client!.setSeriesAdult(seriesId, v === 'auto' ? null : v === 'yes'))}
            options={[
              { value: 'auto', label: t('As the files say'), testID: 'adult-auto' },
              { value: 'yes', label: '18+', testID: 'adult-yes' },
              { value: 'no', label: t('Not 18+'), testID: 'adult-no' },
            ]}
          />
        </View>
        {error ? (
          <Text variant="ui" className="text-destructive">
            {error}
          </Text>
        ) : null}
      </View>
    </SheetFrame>
  );
}
