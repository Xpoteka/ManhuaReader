import { Link } from 'expo-router';
import { BookmarkCheck, BookmarkPlus, Play } from 'lucide-react-native';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';

import type { SeriesCard as Card } from '@/lib/api';
import { cardSubtitle, readFraction } from '@/lib/library';
import { cn } from '@/lib/utils';

import { Cover } from './Cover';
import { Badge } from './ui/badge';
import { Icon } from './ui/icon';
import { Progress } from './ui/misc';
import { Text } from './ui/text';

/**
 * A cover in a library grid. With `onToggleLibrary` (the server library) it gets a button to add
 * the series to the user's own library, or shows that it is in there.
 */
export function SeriesTile({
  s,
  width,
  subtitle,
  onToggleLibrary,
  pending,
}: {
  s: Card;
  width: number;
  subtitle?: string;
  onToggleLibrary?: (s: Card) => void;
  pending?: boolean;
}) {
  const fraction = readFraction(s);
  return (
    <View style={{ width }} className="group">
      <Link href={`/series/${s.id}`} asChild>
        <Pressable testID={`series-${s.id}`} accessibilityLabel={s.title} style={{ width }} className="gap-2">
          <View
            className={cn(
              'overflow-hidden rounded-xl border border-border/60 shadow-sm shadow-black/20',
              Platform.select({ web: 'transition-transform duration-200 group-hover:-translate-y-1 group-hover:shadow-lg' }),
            )}>
            <Cover seriesId={s.id} poster={s.poster} className="rounded-none" />
            {s.unread > 0 ? <Badge label={s.unread > 999 ? '999+' : s.unread} className="absolute right-2 top-2 shadow-sm" /> : null}
            {s.adult ? <Badge variant="destructive" label="18+" className="absolute left-2 top-2" /> : null}
            {fraction > 0 && fraction < 1 ? (
              <Progress value={fraction} className="absolute bottom-0 left-0 right-0 h-1 rounded-none bg-black/40" indicatorClassName="rounded-none" />
            ) : null}
          </View>
          <View className="gap-0.5 px-0.5">
            <Text numberOfLines={2} className="text-sm font-semibold leading-tight">
              {s.title}
            </Text>
            <Text numberOfLines={1} className="text-xs text-muted-foreground">
              {subtitle ?? cardSubtitle(s)}
            </Text>
          </View>
        </Pressable>
      </Link>
      {onToggleLibrary ? (
        <Pressable
          testID={`toggle-library-${s.id}`}
          accessibilityLabel={s.in_library ? `Remove ${s.title} from my library` : `Add ${s.title} to my library`}
          role="button"
          onPress={() => onToggleLibrary(s)}
          disabled={pending}
          hitSlop={6}
          style={{ top: width * 1.5 - 44 }}
          className={cn(
            'absolute right-2 h-9 w-9 items-center justify-center rounded-full border shadow-md shadow-black/30',
            s.in_library ? 'border-primary bg-primary' : 'border-white/15 bg-black/65',
            Platform.select({ web: 'transition-colors hover:bg-primary hover:border-primary' }),
          )}>
          {pending ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Icon as={s.in_library ? BookmarkCheck : BookmarkPlus} size={17} className="text-white" />
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

/** A wide card for "Continue reading": cover, next chapter and progress. */
export function ContinueCard({ s, width }: { s: Card; width: number }) {
  const next = s.next;
  const inChapter = next?.progress && !next.progress.completed && next.progress.pages ? (next.progress.page + 1) / next.progress.pages : 0;
  return (
    <Link href={next ? `/read/${next.id}` : `/series/${s.id}`} asChild>
      <Pressable
        testID={`continue-${s.id}`}
        accessibilityLabel={`Continue ${s.title}`}
        style={{ width }}
        className={cn(
          'flex-row gap-3 rounded-xl border border-border bg-card p-2.5',
          Platform.select({ web: 'transition-colors hover:bg-accent' }),
        )}>
        <Cover seriesId={s.id} poster={s.poster} style={{ width: 56 }} className="rounded-md" />
        <View className="min-w-0 flex-1 justify-between py-0.5">
          <View className="gap-0.5">
            <Text numberOfLines={1} className="text-sm font-semibold">
              {s.title}
            </Text>
            <Text numberOfLines={1} className="text-xs text-muted-foreground">
              {next ? `${next.label}${next.progress && !next.progress.completed ? ` · page ${next.progress.page + 1}` : ''}` : 'All read'}
            </Text>
          </View>
          <View className="flex-row items-center gap-2">
            <Progress value={inChapter || readFraction(s)} className="h-1 flex-1" />
            <View className="h-7 w-7 items-center justify-center rounded-full bg-primary">
              <Icon as={Play} size={13} className="ml-0.5 text-primary-foreground" />
            </View>
          </View>
        </View>
      </Pressable>
    </Link>
  );
}
