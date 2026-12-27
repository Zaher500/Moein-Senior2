// Entry of the lazily loaded quizzes chunk (see app/router.tsx). Its file name names the built
// chunk (quizzesChunk-*.js), which .size-limit.json measures on its own.
import './quizzesI18n';

export { DeleteQuizDialog } from './DeleteQuizDialog';
export { LogoutWithUnsaved } from './LogoutWithUnsaved';
export { QuizPage } from './QuizPage';
export { QuizWatch } from './QuizWatch';
export { loadForms, QuizzesPage } from './QuizzesPage';
export { ResultPage } from './ResultPage';

// Not used by these pages yet (the list of quizzes will delete with Undo). With them here, all three areas share
// the same small parts, and the bundler keeps those in one file. Without them it makes two, and an open conversation
// waits for one more request (Lighthouse 84 instead of 85).
export { ConfirmDeleteDialog } from '../../shared/ui/ConfirmDeleteDialog';
export { createDeleteQueue } from '../../shared/undo/deleteQueue';
export { useUndoDelete } from '../../shared/undo/useUndoDelete';
export { useMutation } from '@tanstack/react-query';
export { FileDrop } from '../../shared/ui/FileDrop';
export { TextField } from '../../shared/ui/TextField';
