import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { describeError } from '../../shared/api/messages';
import { cn } from '../../shared/lib/cn';
import { useAddedIds } from '../../shared/lib/useAddedIds';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useToast } from '../../shared/ui/Toast';
import type { CourseSummary } from './api';
import { CourseCard } from './CourseCard';
import { CourseFormDialog } from './CourseFormDialog';
import { DeleteCourseDialog } from './DeleteCourseDialog';
import { COURSE_PAGE_CLASS } from './layout';
import { pendingDeletes } from './pendingDeletes';
import { useCourses } from './queries';
import { useSummaryWatch } from './useLecturePolling';

type OpenDialog = { kind: 'create' } | { kind: 'edit'; course: CourseSummary } | { kind: 'delete'; course: CourseSummary } | null;

/** /courses: the student's courses as cards, with create, edit and delete. The h1 is in the shell header. */
export function MyCoursesPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const toast = useToast();
  const courses = useCourses();
  // Summaries seen processing during this visit: their checks go on here, with a toast when ready.
  useSummaryWatch();
  const hidden = useSyncExternalStore(pendingDeletes.subscribe, pendingDeletes.getSnapshot);
  // Courses waiting for their DELETE (undo window) are not shown.
  const shown = useMemo(() => courses.data?.filter((c) => !hidden.has(c.course_id)), [courses.data, hidden]);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  // Only one "add" button is on screen: the toolbar one, or the empty-state one when there are no courses.
  const addButton = useRef<HTMLButtonElement>(null);
  const emptyAddButton = useRef<HTMLButtonElement>(null);
  const isEmpty = shown?.length === 0;
  // A course added while the page is open fades in; the first list does not.
  const addedCards = useAddedIds(shown?.map((c) => c.course_id));
  // Content that replaces the loading skeleton fades in (content from the cache does not).
  const contentEnter = useContentEnter(!!courses.data);
  const close = () => setDialog(null);

  // Data first: a failed background refetch keeps showing the courses we already have.
  let content;
  if (isEmpty) {
    content = (
      <div
        className={cn(
          'flex flex-col items-center gap-4 rounded-md border border-outline-variant bg-surface p-8 text-center sm:p-12',
          contentEnter,
        )}
      >
        <span className="flex size-14 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
          <Icon name="libraryBooks" size={28} />
        </span>
        <h2 className="font-headline text-headline-md text-on-surface">{t('courses.empty.title')}</h2>
        <p className="max-w-md text-body-lg text-on-surface-variant">{t('courses.empty.body')}</p>
        <Button ref={emptyAddButton} icon="add" onClick={() => setDialog({ kind: 'create' })} className="mt-2">
          {t('courses.empty.action')}
        </Button>
      </div>
    );
  } else if (shown) {
    content = (
      <ul className={cn('grid grid-cols-1 gap-6 md:grid-cols-2', contentEnter)}>
        {shown.map((course) => (
          <li key={course.course_id} data-glide={course.course_id} className={cn('flex', addedCards.has(course.course_id) && 'item-enter')}>
            <CourseCard
              course={course}
              onEdit={() => setDialog({ kind: 'edit', course })}
              onDelete={() => setDialog({ kind: 'delete', course })}
            />
          </li>
        ))}
      </ul>
    );
  } else if (courses.isError) {
    content = (
      <Banner
        tone="error"
        action={
          <Button variant="secondary" size="sm" icon="refresh" loading={courses.isFetching} onClick={() => void courses.refetch()}>
            {t('common.retry')}
          </Button>
        }
      >
        <p className="font-medium">{t('courses.loadError')}</p>
        <p>{errorText(describeError(courses.error))}</p>
      </Banner>
    );
  } else {
    content = (
      <div aria-busy="true" className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <span className="sr-only" role="status">
          {t('courses.loading')}
        </span>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col gap-5 rounded-md border border-outline-variant bg-surface p-6">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-16 w-full" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={COURSE_PAGE_CLASS}>
      {!isEmpty && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-body-lg text-on-surface-variant" aria-live="polite">
            {shown ? t('courses.count', { count: shown.length }) : null}
          </p>
          <Button ref={addButton} icon="add" onClick={() => setDialog({ kind: 'create' })}>
            {t('courses.add')}
          </Button>
        </div>
      )}

      {content}

      {(dialog?.kind === 'create' || dialog?.kind === 'edit') && (
        <CourseFormDialog
          course={dialog.kind === 'edit' ? dialog.course : undefined}
          onClose={close}
          onSaved={(name) => {
            close();
            toast.show({ tone: 'success', message: t(dialog.kind === 'edit' ? 'courses.form.updated' : 'courses.form.created', { name }) });
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <DeleteCourseDialog
          course={dialog.course}
          onClose={close}
          onStarted={() =>
            // The card (and the button that opened the dialog) is gone: continue from the add button
            // that is on screen now (the empty-state one after the last course).
            requestAnimationFrame(() => (addButton.current ?? emptyAddButton.current)?.focus())
          }
        />
      )}
    </div>
  );
}
