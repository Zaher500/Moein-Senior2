// Entry of the lazily loaded courses chunk (see app/router.tsx). Its file name names the built
// chunk (coursesChunk-*.js), which .size-limit.json measures on its own.
export { CoursePage } from './CoursePage';
export { MyCoursesPage } from './MyCoursesPage';
export { LecturePage } from './LecturePage';
/** For the first course, on the home page. */
export { CourseFormDialog } from './CourseFormDialog';

// Not used by these pages: like this it stays in the file of small parts all areas share (see quizzesChunk.ts).
export { useNow } from '../../shared/lib/useNow';
