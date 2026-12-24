import { useTranslation } from 'react-i18next';
import { ConfirmDeleteDialog } from '../../shared/ui/ConfirmDeleteDialog';
import type { CourseSummary } from './api';
import { useUndoableDelete } from './useUndoableDelete';

interface DeleteCourseDialogProps {
  course: Pick<CourseSummary, 'course_id' | 'course_name'>;
  onClose: () => void;
  /** Confirmed: the dialog is closed and the course is hidden; its toast offers Undo for 10 s. */
  onStarted: () => void;
}

/**
 * Confirms a course delete. The delete itself works like a lecture's (useUndoableDelete): hidden at
 * once, sent when the undo window ends, "deleted" only after the server confirms, and back with
 * Retry if it fails (e.g. 503 when the search service is down: the backend then deletes nothing).
 * Render only while open.
 */
export function DeleteCourseDialog({ course, onClose, onStarted }: DeleteCourseDialogProps) {
  const { t } = useTranslation();
  const remove = useUndoableDelete();

  return (
    <ConfirmDeleteDialog
      name={course.course_name}
      body={t('courses.delete.body')}
      onConfirm={() => {
        onClose();
        remove({ courseId: course.course_id, name: course.course_name });
        onStarted();
      }}
      onClose={onClose}
    />
  );
}
