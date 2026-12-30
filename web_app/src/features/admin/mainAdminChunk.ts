// Entry of the main admin's own pages: other admins never download them. .size-limit.json measures mainAdminChunk-*.js.
// With this import, what both parts of the panel use stays in the admin chunk, and is no third file.
import './adminChunk';
import './mainAdminI18n';

export { AdminsPage } from './AdminsPage';
export { LogsPage } from './LogsPage';

// Not used here: Menu and these two are one file for the student's pages, and stay one (see quizzesChunk.ts).
export { ProgressBar } from '../../shared/ui/ProgressBar';
export * from '../quizzes/fileTypes';
