/**
 * Settings › Library › Add a library (1.22.0): browse the folders mounted into ManhuaReader and add
 * one, instead of typing a path. Only folders the server can see are listed; the note under the list
 * says how to mount another one (a volume in the app's YAML), since that can't be done from here.
 */
import { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { Badge } from '@/shared/ui/atoms/badge';
import { Button } from '@/shared/ui/molecules/button';
import { Icon } from '@/shared/ui/atoms/icon';
import { Text } from '@/shared/ui/atoms/text';
import type { FolderListing, LibraryKind, ServerFolder } from '@/domains/library/model/types';
import { useSession } from '@/shared/session/session';
import { cn } from '@/shared/lib/utils';
import { N_, t } from '@/shared/i18n/i18n';

/** Folders shown at first; the rest behind "Show more" (a library can hold thousands of series). */
const PAGE = 40;

const KIND_SHORT: Record<LibraryKind, string> = {
  comics: N_('Manhua library'),
  books: N_('Book library'),
};

function FolderRow({ folder, label, onPress }: { folder: ServerFolder; label: string; onPress: () => void }) {
  const missing = folder.exists === false;
  return (
    <Pressable
      testID={`folder-${label}`}
      role="button"
      accessibilityLabel={t('Open {path}', { path: folder.path })}
      disabled={missing}
      onPress={onPress}
      className={cn('min-h-11 flex-row items-center gap-3 rounded-md px-2 active:bg-accent', Platform.select({ web: 'hover:bg-accent' }))}>
      <Icon name="drive" size={16} className="text-muted-foreground" />
      <Text variant="ui" numberOfLines={1} className={cn('min-w-0 flex-1', missing && 'text-muted-foreground')}>
        {label}
      </Text>
      {folder.library ? (
        <Badge variant="wash" className="self-center">
          <Text>{KIND_SHORT[folder.library.kind] ? t(KIND_SHORT[folder.library.kind]) : t('Library')}</Text>
        </Badge>
      ) : null}
      {missing ? (
        <Text variant="caption" className="text-muted-foreground">{t('Not mounted')}</Text>
      ) : (
        <Icon name="chevron" size={16} className="text-muted-foreground" />
      )}
    </Pressable>
  );
}

export function FolderPicker({ kind, busy, onAdd }: { kind: LibraryKind; busy: boolean; onAdd: (path: string) => void }) {
  const { client, handleError } = useSession();
  const [at, setAt] = useState<FolderListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [shown, setShown] = useState(PAGE);

  const open = useCallback(
    (path: string | null) => {
      if (!client) return;
      setLoading(true);
      setError(null);
      client
        .folders(path)
        .then((x) => {
          setAt(x);
          setShown(PAGE);
        })
        .catch((e) => setError(handleError(e)))
        .finally(() => setLoading(false));
    },
    [client, handleError],
  );
  useEffect(() => {
    client
      ?.folders(null)
      .then(setAt)
      .catch((e) => setError(handleError(e)));
  }, [client, handleError]);

  const atTop = !at?.path;
  const list: ServerFolder[] = atTop ? (at?.places ?? []) : (at?.folders ?? []);
  const isLibrary = !!at?.library;

  return (
    <View testID="folder-picker" className="gap-1.5 rounded-md border-hairline border-border p-2">
      <View className="min-h-9 flex-row items-center gap-2">
        {atTop ? (
          <Text variant="ui-strong" className="min-w-0 flex-1 px-1">{t('Folders ManhuaReader can see')}</Text>
        ) : (
          <>
            <Button
              testID="folder-up"
              title={at?.parent ? t('Up') : t('All folders')}
              icon="back"
              variant="ghost"
              size="sm"
              onPress={() => open(at?.parent ?? null)}
            />
            <Text testID="folder-path" variant="ui-strong" selectable numberOfLines={2} className="min-w-0 flex-1">
              {at?.path}
            </Text>
          </>
        )}
      </View>

      {list.slice(0, shown).map((f) => (
        <FolderRow key={f.path} folder={f} label={atTop ? f.path : (f.name ?? f.path)} onPress={() => open(f.path)} />
      ))}
      {list.length > shown ? (
        <Button
          title={t('Show {min} more', { min: Math.min(PAGE * 5, list.length - shown) })}
          variant="link"
          size="sm"
          className="self-start"
          onPress={() => setShown(shown + PAGE * 5)}
        />
      ) : null}
      {at && !atTop && !list.length ? (
        <Text variant="caption" className="px-2 py-1 text-muted-foreground">{t('No folders in here.')}</Text>
      ) : null}
      {at?.more ? (
        <Text variant="caption" className="px-2 text-muted-foreground">{t('Only the first 1,000 folders are listed.')}</Text>
      ) : null}
      {!at && !error ? (
        <Text variant="caption" className="px-2 text-muted-foreground">
          {loading ? t('Looking…') : t('Looking for folders…')}
        </Text>
      ) : null}
      {error ? (
        <Text testID="folder-error" variant="caption" className="px-2 text-destructive">
          {error}
        </Text>
      ) : null}

      {at && !atTop ? (
        <View className="gap-1.5 border-t-hairline border-border px-1 pt-2">
          {at.overlaps?.length ? (
            <Text testID="folder-overlap" variant="caption" className="text-muted-foreground">
              {t('Already read as part of {overlaps}: its series would show twice. Remove that library first, or pick the folder that holds the series.', { overlaps: at.overlaps.join(', ') })}
            </Text>
          ) : null}
          {isLibrary ? (
            <Text variant="caption" className="text-muted-foreground">{t('This folder is already a library.')}</Text>
          ) : (
            <Button
              testID="folder-add"
              title={kind === 'books' ? t('Add as a book library') : t('Add as a manhua library')}
              icon="plus"
              size="sm"
              className="self-start"
              busy={busy}
              onPress={() => onAdd(at.path!)}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}
