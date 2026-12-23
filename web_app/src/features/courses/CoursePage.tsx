import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { cn } from '../../shared/lib/cn';
import { useAddedIds } from '../../shared/lib/useAddedIds';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { ConfirmDeleteDialog } from '../../shared/ui/ConfirmDeleteDialog';
import { NameText } from '../../shared/ui/NameText';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useToast } from '../../shared/ui/Toast';
import type { CourseLecture, LectureStatus } from './api';
import { CourseFormDialog } from './CourseFormDialog';
import { DeleteCourseDialog } from './DeleteCourseDialog';
import { COURSE_PAGE_CLASS } from './layout';
import { LectureRow } from './LectureRow';
import { rowStatusOf } from './LectureStatusChip';
import { isUuid } from './names';
import { pendingDeletes } from './pendingDeletes';
import { useCourseLectures } from './queries';
import { RenameLectureDialog } from './RenameLectureDialog';
import { UploadLectureDialog } from './UploadLectureDialog';
import { useLectureDelete } from './useLectureDelete';
import { useLecturePolling } from './useLecturePolling';

type OpenDialog =
  | { kind: 'editCourse' }
  | { kind: 'deleteCourse' }
  | { kind: 'upload' }
  | { kind: 'rename'; lecture: CourseLecture }
  | { kind: 'deleteLecture'; lecture: CourseLecture }
  | null;

/** /courses/:courseId. Keyed by the id, so moving to another course starts fresh (poller included). */
export function CoursePage() {
  const { courseId = '' } = useParams();
  return <CoursePageContent key={courseId} courseId={courseId} />;
}

function CoursePageContent({ courseId }: { courseId: string }) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const toast = useToast();
  const navigate = useNavigate();
  const validId = isUuid(courseId);
  const query = useCourseLectures(courseId, validId);
  const hidden = useSyncExternalStore(pendingDeletes.subscribe, pendingDeletes.getSnapshot);
  const removeLecture = useLectureDelete();
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [announcement, setAnnouncement] = useState('');
  const lecturesHeading = useRef<HTMLHeadingElement>(null);
  const close = () => setDialog(null);

  // Lectures waiting for their DELETE (undo window) are not shown.
  const lectures = useMemo(() => (query.data?.lectures ?? []).filter((l) => !hidden.has(l.lecture_id)), [query.data, hidden]);
  // Rows added while the page is open (upload, undo) fade in; the first list does not.
  const addedRows = useAddedIds(query.data ? lectures.map((l) => l.lecture_id) : undefined);
  // Content that replaces the loading skeleton fades in (content from the cache does not).
  const contentEnter = useContentEnter(!!query.data);
  const polling = useLecturePolling(courseId, lectures, (lecture, status: LectureStatus) =>
    setAnnouncement(t(status === 'READY' ? 'lectures.announce.ready' : 'lectures.announce.failed', { name: lecture.lectureName })),
  );

  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar-u-nu-latn' : 'en', { dateStyle: 'medium' }),
    [i18n.language],
  );

  const notFound = !validId || (isApiError(query.error) && query.error.status === 404 && !query.data);
  if (notFound) return <CourseNotFound />;

  if (!query.data) {
    return (
      <div className={COURSE_PAGE_CLASS}>
        <BackLink />
        {query.isError ? (
          <Banner
            tone="error"
            action={
              <Button variant="secondary" size="sm" icon="refresh" loading={query.isFetching} onClick={() => void query.refetch()}>
                {t('common.retry')}
              </Button>
            }
          >
            <p className="font-medium">{t('course.loadError')}</p>
            <p>{errorText(describeError(query.error))}</p>
          </Banner>
        ) : (
          <div aria-busy="true" className="flex flex-col gap-6">
            <span className="sr-only" role="status">
              {t('course.loading')}
            </span>
            <div className="flex flex-col gap-3 rounded-md border border-outline-variant bg-surface p-6">
              <Skeleton className="h-7 w-1/2" />
              <Skeleton className="h-4 w-1/4" />
            </div>
            <div className="flex flex-col gap-4 rounded-md border border-outline-variant bg-surface p-6">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  const course = query.data.course;
  const names = lectures.map((l) => l.lecture_name);
  const openUpload = () => setDialog({ kind: 'upload' });

  return (
    <div className={COURSE_PAGE_CLASS}>
      <BackLink />

      <section
        aria-labelledby="course-title"
        className={cn(
          'flex flex-col gap-4 rounded-md border border-outline-variant bg-surface p-6 sm:flex-row sm:items-start sm:justify-between',
          contentEnter,
        )}
      >
        <div className="min-w-0">
          <h2 id="course-title" className="font-headline text-headline-md text-on-surface [overflow-wrap:anywhere]">
            {course.course_name}
          </h2>
          {course.course_teacher && <p className="mt-1 text-body-lg text-on-surface-variant [overflow-wrap:anywhere]">{course.course_teacher}</p>}
          <p className="mt-3 text-label-md text-on-surface-variant tabular-nums">{t('courses.lectureCount', { count: lectures.length })}</p>
        </div>
        <div className="-ms-2 flex shrink-0 flex-wrap items-center gap-1 sm:ms-0">
          <Button variant="ghost" size="sm" icon="edit" onClick={() => setDialog({ kind: 'editCourse' })} aria-label={t('courses.card.editLabel', { name: course.course_name })}>
            {t('courses.card.edit')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon="delete"
            onClick={() => setDialog({ kind: 'deleteCourse' })}
            aria-label={t('courses.card.deleteLabel', { name: course.course_name })}
          >
            {t('courses.card.delete')}
          </Button>
        </div>
      </section>

      <section aria-labelledby="lectures-title" className={cn('flex flex-col gap-4', contentEnter)}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h3 id="lectures-title" ref={lecturesHeading} tabIndex={-1} className="font-headline text-headline-sm text-on-surface outline-none">
            {t('lectures.title')}
          </h3>
          {lectures.length > 0 && (
            <Button icon="upload" onClick={openUpload}>
              {t('lectures.upload.action')}
            </Button>
          )}
        </div>

        {lectures.length === 0 ? (
          <div className="flex flex-col items-center gap-4 rounded-md border border-outline-variant bg-surface p-8 text-center sm:p-12">
            <span className="flex size-14 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
              <Icon name="upload" size={28} />
            </span>
            <p className="font-headline text-headline-sm text-on-surface">{t('lectures.empty.title')}</p>
            <p className="max-w-md text-body-lg text-on-surface-variant">{t('lectures.empty.body')}</p>
            <Button icon="upload" onClick={openUpload} className="mt-2">
              {t('lectures.upload.action')}
            </Button>
          </div>
        ) : (
          <ul className="divide-y divide-outline-variant rounded-md border border-outline-variant bg-surface">
            {lectures.map((lecture) => (
              <LectureRow
                key={lecture.lecture_id}
                className={addedRows.has(lecture.lecture_id) ? 'item-enter' : undefined}
                courseId={courseId}
                lecture={lecture}
                status={rowStatusOf(lecture, polling)}
                dateText={dateFormat.format(new Date(lecture.created_at))}
                onCheckAgain={() => polling.checkAgain(lecture.lecture_id)}
                onRename={() => setDialog({ kind: 'rename', lecture })}
                onDelete={() => setDialog({ kind: 'deleteLecture', lecture })}
              />
            ))}
          </ul>
        )}
      </section>

      {/* READY / FAILED found by polling. */}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      {dialog?.kind === 'editCourse' && (
        <CourseFormDialog
          course={course}
          onClose={close}
          onSaved={(name) => {
            close();
            toast.show({ tone: 'success', message: t('courses.form.updated', { name }) });
          }}
        />
      )}
      {dialog?.kind === 'deleteCourse' && (
        <DeleteCourseDialog
          course={course}
          onClose={close}
          onDeleted={(name) => {
            toast.show({ tone: 'success', message: t('courses.delete.done', { name }) });
            void navigate('/courses', { replace: true });
          }}
        />
      )}
      {dialog?.kind === 'upload' && (
        <UploadLectureDialog
          courseId={courseId}
          existingNames={names}
          onClose={close}
          onUploaded={(name) => {
            close();
            toast.show({ tone: 'success', message: t('lectures.upload.done', { name }) });
          }}
          onCancelledAfterSend={(name) => toast.show({ message: t('lectures.upload.cancelledAfterSend', { name }) })}
        />
      )}
      {dialog?.kind === 'deleteLecture' && (
        <ConfirmDeleteDialog
          name={dialog.lecture.lecture_name}
          body={t('lectures.delete.confirmBody')}
          onClose={close}
          onConfirm={() => {
            const { lecture_id: lectureId, lecture_name: lectureName } = dialog.lecture;
            close();
            removeLecture({ courseId, lectureId, lectureName });
            // The row is gone with its Delete button: continue from the list's heading.
            requestAnimationFrame(() => lecturesHeading.current?.focus());
          }}
        />
      )}
      {dialog?.kind === 'rename' && (
        <RenameLectureDialog
          courseId={courseId}
          lecture={dialog.lecture}
          otherNames={names.filter((n) => n !== dialog.lecture.lecture_name)}
          onClose={close}
          onRenamed={(name) => {
            close();
            toast.show({ tone: 'success', message: t('lectures.rename.done', { name }) });
          }}
        />
      )}
    </div>
  );
}

function BackLink() {
  const { t } = useTranslation();
  return <BackLinkTo to="/courses" label={t('course.back')} />;
}

interface BackLabelProps {
  /** The words ("Back to my courses", or "Back to" when a name follows). */
  label: string;
  /** A name the student typed, cut at its own end (the words before it stay whole). */
  name?: string;
}

/** The "back" link at the top of the course and lecture pages. */
export function BackLinkTo({ to, label, name, fullLabel }: BackLabelProps & { to: string; fullLabel?: string }) {
  return (
    <Link
      to={to}
      aria-label={name === undefined ? undefined : fullLabel}
      className={buttonClass({ variant: 'ghost', size: 'sm', className: '-ms-3 max-w-full self-start' })}
    >
      <Icon name="arrowBack" size={18} />
      <BackLabel label={label} name={name} />
    </Link>
  );
}

/** The words of a back link; with a name, only the name is cut when space runs out. */
export function BackLabel({ label, name }: BackLabelProps) {
  if (name === undefined) return <span className="min-w-0 truncate-text">{label}</span>;
  return (
    <>
      <span className="shrink-0">{label}</span>
      {/* A real space, so the text reads "Back to X" (assistive tech, copy); flex does not draw it. */}{' '}
      <NameText className="-ms-1 min-w-0">{name}</NameText>
    </>
  );
}

function CourseNotFound() {
  const { t } = useTranslation();
  return (
    <div className={COURSE_PAGE_CLASS}>
      <div className="flex flex-col items-center gap-4 rounded-md border border-outline-variant bg-surface p-8 text-center sm:p-12">
        <span className="flex size-14 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
          <Icon name="searchOff" size={28} />
        </span>
        <h2 className="font-headline text-headline-md text-on-surface">{t('course.notFound.title')}</h2>
        <p className="max-w-md text-body-lg text-on-surface-variant">{t('course.notFound.body')}</p>
        <Link to="/courses" className={buttonClass({ className: 'mt-2' })}>
          {t('course.back')}
        </Link>
      </div>
    </div>
  );
}
