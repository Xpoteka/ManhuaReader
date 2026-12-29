/** Finding a chapter in a long list (1.49.0): its number, or where the reader is. */
import { useState } from 'react';
import { View } from 'react-native';

import type { ChapterItem } from '../model/types';
import { chapterNear } from '../model/metadata';
import { Button } from '@/shared/ui/molecules/button';
import { Input } from '@/shared/ui/molecules/input';
import { SheetFrame } from '@/shared/ui/organisms/sheet/Sheet';
import { Text } from '@/shared/ui/atoms/text';
import { t } from '@/shared/i18n/i18n';

export function JumpSheet({
  chapters,
  here,
  onClose,
  onJump,
}: {
  chapters: ChapterItem[];
  /** The chapter to read next, or none when all are read. */
  here: { id: number; label: string } | null;
  onClose: () => void;
  onJump: (chapterId: number) => void;
}) {
  const [text, setText] = useState('');
  const found = chapterNear(chapters, text);
  const go = () => {
    if (found) onJump(found.id);
  };
  return (
    <SheetFrame visible onClose={onClose} testID="jump-sheet">
      <View className="gap-4 p-5">
        <Input
          testID="jump-number"
          label={t('Go to chapter')}
          autoFocus
          inputMode="decimal"
          returnKeyType="go"
          value={text}
          onChangeText={setText}
          onSubmitEditing={go}
          error={text.trim() && !found ? t('Type a chapter number, like 57 or 12.5.') : undefined}
        />
        <Button testID="jump-go" title={found ? t('Go to {label}', { label: found.label }) : t('Go')} disabled={!found} onPress={go} />
        {here ? (
          <View className="gap-1.5">
            <Button testID="jump-here" variant="outline" title={t('Go to where I am')} onPress={() => onJump(here.id)} />
            <Text variant="caption" className="text-center text-muted-foreground">
              {here.label}
            </Text>
          </View>
        ) : null}
      </View>
    </SheetFrame>
  );
}
