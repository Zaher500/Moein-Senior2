import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { describeError } from '../../shared/api/messages';
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog';
import type { CourseSummary } from './api';
import { useDeleteCourse } from './queries';

interface DeleteCourseDialogProps {
  course: Pick<CourseSummary, 'course_id' | 'course_name'>;
  onClose: () => void;
  onDeleted: (courseName: string) => void;
}

/**
 * Confirms a course delete and stays open while it runs. When the search service (RAG) is down
 * the backend deletes nothing and answers 503; that message shows here, with "Try again".
 * Render only while open.
 */
export function DeleteCourseDialog({ course, onClose, onDeleted }: DeleteCourseDialogProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const remove = useDeleteCourse();

  return (
    <ConfirmDialog
      title={t('courses.delete.title', { name: course.course_name })}
      confirmLabel={t('courses.delete.confirm')}
      onConfirm={() => remove.mutate(course.course_id, { onSuccess: () => onDeleted(course.course_name) })}
      onClose={onClose}
      busy={remove.isPending}
      error={remove.isError ? errorText(describeError(remove.error)) : null}
    >
      <p>{t('courses.delete.body')}</p>
    </ConfirmDialog>
  );
}
