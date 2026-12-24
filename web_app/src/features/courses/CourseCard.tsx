import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { Menu } from '../../shared/ui/Menu';
import { NameText } from '../../shared/ui/NameText';
import type { CourseSummary } from './api';
import { countHidden, pendingDeletes } from './pendingDeletes';

interface CourseCardProps {
  course: CourseSummary;
  onEdit: () => void;
  onDelete: () => void;
}

/** Router state that opens the upload dialog when the course page opens. */
export const OPEN_UPLOAD = { upload: true };

/**
 * One course in the grid. The whole card opens the course: the name's link is stretched over it
 * (one real link, nothing nested in it). The "⋯" menu (Edit, Delete) and, with no lectures yet,
 * "Upload lecture" sit above that link.
 */
export function CourseCard({ course, onEdit, onDelete }: CourseCardProps) {
  const { t } = useTranslation();
  // Lectures in their undo window are left out (names and count), also after a refetch.
  const pending = useSyncExternalStore(pendingDeletes.subscribe, pendingDeletes.getSnapshot);
  const previews = course.lectures.filter((l) => !pending.has(l.lecture_id));
  const count = Math.max(0, course.lecture_count - countHidden(pending, course.course_id));
  const hidden = count - previews.length;
  const courseUrl = `/courses/${course.course_id}`;
  const name = course.course_name;

  return (
    <article className="group relative flex w-full flex-col gap-5 rounded-md border border-outline-variant bg-surface p-6 transition-colors duration-(--motion-state) hover:border-primary">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-headline text-headline-sm text-on-surface [overflow-wrap:anywhere]">
            <Link
              to={courseUrl}
              data-course-link={course.course_id}
              className="focus-visible:outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-focus"
            >
              {name}
            </Link>
          </h2>
          {course.course_teacher && (
            <p className="mt-1 text-body-md text-on-surface-variant [overflow-wrap:anywhere]">{course.course_teacher}</p>
          )}
        </div>
        <Menu
          label={t('common.optionsFor', { name })}
          className="-me-2 -mt-1"
          items={[
            { label: t('courses.card.edit'), icon: 'edit', onSelect: onEdit },
            { label: t('courses.card.delete'), icon: 'delete', onSelect: onDelete, danger: true },
          ]}
        />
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

      <div className="flex items-center justify-between gap-3">
        {count > 0 ? (
          <span className="rounded-sm bg-surface-container px-2.5 py-1 text-label-md text-on-surface-variant tabular-nums">
            {t('courses.lectureCount', { count })}
          </span>
        ) : (
          <Link
            to={courseUrl}
            state={OPEN_UPLOAD}
            aria-label={t('courses.card.uploadLabel', { name })}
            className={buttonClass({ variant: 'secondary', size: 'sm', className: 'relative z-10' })}
          >
            <Icon name="upload" size={18} />
            {t('lectures.upload.action')}
          </Link>
        )}
        <Icon
          name="arrowForward"
          className="text-on-surface-variant transition-[translate,color] duration-(--motion-state) group-hover:text-primary motion-safe:group-hover:translate-x-1 motion-safe:rtl:group-hover:-translate-x-1"
        />
      </div>
    </article>
  );
}
