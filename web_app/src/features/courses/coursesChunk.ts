// Entry of the lazily loaded courses chunk (see app/router.tsx). Its file name names the built
// chunk (coursesChunk-*.js), which .size-limit.json measures on its own.
export { CoursePage } from './CoursePage';
export { MyCoursesPage } from './MyCoursesPage';
export { LecturePage } from './LecturePage';
/** For the first course, on the home page. */
export { CourseFormDialog } from './CourseFormDialog';
// For the admin panel (features/admin).
export { RenameLectureDialog } from './RenameLectureDialog';
export { UploadLectureDialog, type UploadRequest } from './UploadLectureDialog';
export { canCheckAgain, LectureStatusChip, type RowStatus } from './LectureStatusChip';
export { LecturePoller } from './lecturePolling';
export { downloadName, saveBlob } from './lectureFiles';
export { PdfViewer } from './PdfViewer';

// Not used by these pages: like this it stays in the file of small parts all areas share (see quizzesChunk.ts).
export { useNow } from '../../shared/lib/useNow';
