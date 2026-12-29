import type { AutoSave } from './autoSave';
import { N_, t } from '@/shared/i18n/i18n';

const NAMES: Record<AutoSave, string> = { off: N_('Off'), next: N_('Next chapters'), all: N_('All unread') };

export const autoSaveName = (v: AutoSave) => t(NAMES[v]);
