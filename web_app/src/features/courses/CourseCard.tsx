import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { NameText } from '../../shared/ui/NameText';
import type { CourseSummary } from './api';
import { countHidden, pendingDeletes } from './pendingDeletes';

interface CourseCardProps {
  course: CourseSummary;
  onEdit: () => void;
  onDelete: () => void;
}

/**
 * One course in the grid. Two plain links open the course (the name and "Open course"); Edit and
 * Delete are separate buttons. The card itself is not clickable, so no control is nested in another.
 */
export function CourseCard({ course, onEdit, onDelete }: CourseCardProps) {
  const { t } = useTranslation();
  // Lectures in their undo window are left out (names and count), also after a refetch.
  const pending = useSyncExternalStore(pendingDeletes.subscribe, pendingDeletes.getSnapshot);
  const previews = course.lectures.filter((l) => !pending.has(l.lecture_id));
  const count = Math.max(0, course.lecture_count - countHidden(pending, course.course_id));
  const hidden = count - previews.length;
  const courseUrl = `/courses/${course.course_id}`;

  return (
    <article className="flex w-full flex-col gap-5 rounded-md border border-outline-variant bg-surface p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-headline text-headline-sm text-on-surface [overflow-wrap:anywhere]">
            <Link to={courseUrl} className="rounded-sm hover:text-primary hover:underline">
              {course.course_name}
            </Link>
          </h2>
          {course.course_teacher && (
            <p className="mt-1 text-body-md text-on-surface-variant [overflow-wrap:anywhere]">{course.course_teacher}</p>
          )}
        </div>
        <span className="shrink-0 rounded-sm bg-surface-container px-2.5 py-1 text-label-md text-on-surface-variant tabular-nums">
          {t('courses.lectureCount', { count })}
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-2 border-t border-outline-variant pt-4">
        {previews.length > 0 ? (
          <>
            <span className="text-label-md text-on-surface-variant">{t('courses.card.lectures')}</span>
            <ul className="flex flex-col gap-1.5 text-body-md text-on-surface">
              {previews.map((lecture) => (
                <li key={lecture.lecture_id} className="flex min-w-0 items-center gap-2">
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
                  <NameText>{lecture.lecture_name}</NameText>
                </li>
              ))}
            </ul>
            {hidden > 0 && <span className="text-body-sm text-on-surface-variant">{t('courses.card.more', { count: hidden })}</span>}
          </>
        ) : (
          <p className="text-body-md text-on-surface-variant">{t('courses.card.noLectures')}</p>
        )}
      </div>

      <div className="-mb-2 -ms-2 flex flex-wrap gap-1">
        <Link
          to={courseUrl}
          aria-label={t('courses.card.openLabel', { name: course.course_name })}
          className={buttonClass({ variant: 'ghost', size: 'sm' })}
        >
          <Icon name="arrowForward" size={18} />
          {t('courses.card.open')}
        </Link>
        <Button variant="ghost" size="sm" icon="edit" onClick={onEdit} aria-label={t('courses.card.editLabel', { name: course.course_name })}>
          {t('courses.card.edit')}
        </Button>
        <Button variant="ghost" size="sm" icon="delete" onClick={onDelete} aria-label={t('courses.card.deleteLabel', { name: course.course_name })}>
          {t('courses.card.delete')}
        </Button>
      </div>
    </article>
  );
}
