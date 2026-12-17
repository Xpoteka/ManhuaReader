import { Text } from '@/shared/ui/atoms/text';
import { cn } from '@/shared/lib/utils';

export type Note = { text: string; error: boolean } | null;

/** A line under a settings card: what the last action did, or why it failed. */
export function NoteText({ note, testID }: { note: Note; testID: string }) {
  if (!note) return null;
  return (
    <Text testID={testID} variant="ui" className={cn(note.error ? 'text-destructive' : 'text-muted-foreground')}>
      {note.text}
    </Text>
  );
}
