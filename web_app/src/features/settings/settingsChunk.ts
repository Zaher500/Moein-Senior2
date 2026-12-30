// Entry of the lazily loaded settings chunk (see app/router.tsx); .size-limit.json measures settingsChunk-*.js.
import './settingsI18n';

export { SettingsPage } from './SettingsPage';

// Not used here: with them, the small parts all areas share stay in one file (see quizzesChunk.ts).
export { ConfirmDeleteDialog } from '../../shared/ui/ConfirmDeleteDialog';
export { createDeleteQueue } from '../../shared/undo/deleteQueue';
export { useUndoDelete } from '../../shared/undo/useUndoDelete';
export { useNow } from '../../shared/lib/useNow';
export { formatLongDate } from '../../i18n/formatDate';
export { Skeleton } from '../../shared/ui/Skeleton';
export { NameText } from '../../shared/ui/NameText';
export { isUuid } from '../../shared/lib/uuid';
