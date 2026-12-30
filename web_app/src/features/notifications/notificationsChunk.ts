// Entry of the bell's chunk, loaded once the first page is on the screen (AppShell.tsx).
import './notificationsI18n';

export { NotificationBell } from './NotificationBell';

// Not used here: with them, Dialog stays in one file with the small parts all areas share (see quizzesChunk.ts), and
// no page needs one more request.
export { ConfirmDeleteDialog } from '../../shared/ui/ConfirmDeleteDialog';
export { createDeleteQueue } from '../../shared/undo/deleteQueue';
export { useUndoDelete } from '../../shared/undo/useUndoDelete';
export { useNow } from '../../shared/lib/useNow';
export { formatLongDate } from '../../i18n/formatDate';
export { Skeleton } from '../../shared/ui/Skeleton';
export { NameText } from '../../shared/ui/NameText';
export { isUuid } from '../../shared/lib/uuid';
