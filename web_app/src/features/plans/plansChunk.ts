// Entry of the lazily loaded study plans chunk (see app/router.tsx); .size-limit.json measures plansChunk-*.js.
import './plansI18n';

export { PlanPage } from './PlanPage';
export { PlansPage } from './PlansPage';

// Some are not used here: with them the small parts all areas share stay in one file (see quizzesChunk.ts).
export { ConfirmDeleteDialog } from '../../shared/ui/ConfirmDeleteDialog';
export { createDeleteQueue } from '../../shared/undo/deleteQueue';
export { useUndoDelete } from '../../shared/undo/useUndoDelete';
export { useMutation } from '@tanstack/react-query';
export { FileDrop } from '../../shared/ui/FileDrop';
export { UploadLine } from '../../shared/ui/UploadStatus';
export { TextField } from '../../shared/ui/TextField';
export { Menu } from '../../shared/ui/Menu';
export { useNow } from '../../shared/lib/useNow';
export { describeError } from '../../shared/api/messages';
export { useErrorText } from '../../i18n/useErrorText';
export { isUuid } from '../../shared/lib/uuid';
export { NameText } from '../../shared/ui/NameText';
export { formatLongDate } from '../../i18n/formatDate';
export { lectureReason } from '../quizzes/fileTypes';
