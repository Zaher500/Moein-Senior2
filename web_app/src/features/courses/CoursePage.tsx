import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { formatLongDate } from '../../i18n/formatDate';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { cn } from '../../shared/lib/cn';
import { isUuid } from '../../shared/lib/uuid';
import { useAddedIds } from '../../shared/lib/useAddedIds';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { ConfirmDeleteDialog } from '../../shared/ui/ConfirmDeleteDialog';
import { NameText } from '../../shared/ui/NameText';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useToast } from '../../shared/ui/Toast';
import { lectureReason } from '../quizzes/fileTypes';
import type { CourseLecture, LectureStatus } from './api';
import { OPEN_UPLOAD } from './CourseCard';
import { CourseFormDialog } from './CourseFormDialog';
import { DeleteCourseDialog } from './DeleteCourseDialog';
import { COURSE_PAGE_CLASS } from './layout';
import { LectureRow } from './LectureRow';
import { rowStatusOf } from './LectureStatusChip';
import { deleteKey, pendingDeletes, type PendingDelete } from './pendingDeletes';
import { useCourseLectures } from './queries';
import { QuizSection } from './QuizSection';
import { preloadQuizzes, useQuizForm, useQuizRows, useQuizStart } from './quizParts';
import { RenameLectureDialog } from './RenameLectureDialog';
import { UploadLectureDialog, type UploadRequest } from './UploadLectureDialog';
import { useReplaceLecture } from './useReplaceLecture';
import { useUndoableDelete } from './useUndoableDelete';
import { useLecturePolling } from './useLecturePolling';

type OpenDialog =
  | { kind: 'editCourse' }
  | { kind: 'deleteCourse' }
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
  const location = useLocation();
  const validId = isUuid(courseId);
  const query = useCourseLectures(courseId, validId);
  const hidden = useSyncExternalStore(pendingDeletes.subscribe, pendingDeletes.getSnapshot);
  const removeLecture = useUndoableDelete();
  const replaceLecture = useReplaceLecture();
  // "Upload lecture" on an empty course card opens the page with the upload dialog.
  const openedForUpload = (location.state as typeof OPEN_UPLOAD | null)?.upload === true;
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [upload, setUpload] = useState<(UploadRequest & { replacing?: CourseLecture }) | null>(openedForUpload ? {} : null);
  const [announcement, setAnnouncement] = useState('');
  const [draggingFile, setDraggingFile] = useState(false);
  const lecturesHeading = useRef<HTMLHeadingElement>(null);
  const close = () => setDialog(null);
  // Still there: closed while it sends. That one is shown again.
  const openUpload = (next: NonNullable<typeof upload> = {}) => setUpload((now) => (now ? { ...now } : next));
  const quizForm = useQuizForm(useQuizStart());

  // The course waiting for its DELETE (undo window): only that is shown, with Undo.
  const deletingCourse = hidden.get(courseId);
  // Lectures waiting for their DELETE are not shown (none at all, and none polled, while the course waits).
  const lectures = useMemo(
    () => (deletingCourse ? [] : (query.data?.lectures ?? []).filter((l) => !hidden.has(l.lecture_id))),
    [query.data, hidden, deletingCourse],
  );
  const quizzes = useQuizRows({ courseId }, !!query.data && !deletingCourse);
  // Rows added while the page is open (upload, undo) fade in; the first list does not.
  const addedRows = useAddedIds(query.data ? lectures.map((l) => l.lecture_id) : undefined);
  // Content that replaces the loading skeleton fades in (content from the cache does not).
  const contentEnter = useContentEnter(!!query.data);
  const polling = useLecturePolling(courseId, lectures, (lecture, status: LectureStatus) =>
    setAnnouncement(t(status === 'READY' ? 'lectures.announce.ready' : 'lectures.announce.failed', { name: lecture.lectureName })),
  );

  // Once used, the state is dropped, so going back to this page does not open the dialog again.
  useEffect(() => {
    if (openedForUpload) void navigate(location.pathname, { replace: true, state: null });
  }, [openedForUpload, location.pathname, navigate]);

  // A file dragged over the page can be dropped anywhere on it: the upload dialog opens with it.
  // Not while a dialog is open (the dialog's own drop zone takes it) or before the course loaded.
  const onFileDrag = useEffectEvent((event: DragEvent) => {
    if (!event.dataTransfer?.types.includes('Files') || (event.type === 'dragleave' && event.relatedTarget)) return;
    const allowed = !!query.data && !deletingCourse && !document.querySelector('dialog:modal');
    if (allowed) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    }
    if (event.type === 'drop' && allowed) openUpload({ dropped: [...event.dataTransfer.files] });
    setDraggingFile(allowed && event.type === 'dragover');
  });
  useEffect(() => {
    const listener = (event: DragEvent) => onFileDrag(event);
    const types = ['dragover', 'dragleave', 'drop'] as const;
    for (const type of types) window.addEventListener(type, listener);
    return () => {
      for (const type of types) window.removeEventListener(type, listener);
    };
  }, []);

  const notFound = !validId || (isApiError(query.error) && query.error.status === 404 && !query.data);
  if (notFound) return <CourseNotFound />;
  // Opened by its URL or Back while deleting: no upload or rename can start here.
  if (deletingCourse) {
    return (
      <div className={COURSE_PAGE_CLASS}>
        <BackLink />
        <DeletingNotice item={deletingCourse} />
      </div>
    );
  }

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
  const replacing = upload?.replacing;
  // Names taken in this course; a lecture being replaced gives its name to the new one.
  const names = lectures.filter((l) => l.lecture_id !== replacing?.lecture_id).map((l) => l.lecture_name);
  const quizLectures = lectures.map((lecture) => ({ id: lecture.lecture_id, name: lecture.lecture_name, reason: lectureReason(lecture) }));
  const usable = quizLectures.filter((lecture) => !lecture.reason).length;

  return (
    <div className={COURSE_PAGE_CLASS}>
      <BackLink />

      <section
        aria-labelledby="course-title"
        className={cn('flex flex-wrap items-center justify-between gap-4 rounded-md border border-outline-variant bg-surface p-6', contentEnter)}
      >
        <div className="min-w-0">
          <h2 id="course-title" className="font-headline text-headline-lg text-on-surface [overflow-wrap:anywhere]">
            {course.course_name}
          </h2>
          <p className="mt-1 text-body-md text-on-surface-variant [overflow-wrap:anywhere]">
            {course.course_teacher && <><span>{course.course_teacher}</span> · </>}
            <span>{t('courses.lectureCount', { count: lectures.length })}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon="edit"
            onClick={() => setDialog({ kind: 'editCourse' })}
            aria-label={t('courses.card.editLabel', { name: course.course_name })}
          >
            {t('courses.card.edit')}
          </Button>
          <Button
            variant="dangerOutline"
            size="sm"
            icon="delete"
            onClick={() => setDialog({ kind: 'deleteCourse' })}
            aria-label={t('courses.card.deleteLabel', { name: course.course_name })}
          >
            {t('courses.card.delete')}
          </Button>
          {/* The page's one "Upload lecture" (phones: at the bottom of the screen instead, below). */}
          <Button icon="upload" size="sm" onClick={() => openUpload()} className="max-sm:hidden">
            {t('lectures.upload.action')}
          </Button>
        </div>
      </section>

      <section aria-labelledby="lectures-title" className={cn('rounded-md border border-outline-variant bg-surface', contentEnter)}>
        <div className="flex min-h-[3.75rem] flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-outline-variant px-4 py-2 sm:px-6">
          <h3 id="lectures-title" ref={lecturesHeading} tabIndex={-1} className="py-2 font-headline text-headline-sm text-on-surface outline-none">
            {t('lectures.title')}
          </h3>
          {/* With one usable lecture, its own page has the button. */}
          {usable > 1 && (
            <Button variant="secondary" size="sm" icon="quiz" className="min-h-11 sm:min-h-9" loading={quizForm.opening} onPointerEnter={preloadQuizzes} onFocus={preloadQuizzes} onClick={() => void quizForm.open()}>
              {t('course.quiz')}
            </Button>
          )}
        </div>

        {lectures.length === 0 ? (
          <div className="flex flex-col items-center gap-4 p-8 text-center sm:p-12">
            <span className="flex size-14 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
              <Icon name="upload" size={28} />
            </span>
            <p className="font-headline text-headline-sm text-on-surface">{t('lectures.empty.title')}</p>
            <p className="max-w-md text-body-lg text-on-surface-variant">{t('lectures.empty.body')}</p>
          </div>
        ) : (
          <ul className="divide-y divide-outline-variant">
            {lectures.map((lecture) => (
              <LectureRow
                key={lecture.lecture_id}
                className={addedRows.has(lecture.lecture_id) ? 'item-enter' : undefined}
                courseId={courseId}
                lecture={lecture}
                status={rowStatusOf(lecture, polling)}
                dateText={formatLongDate(lecture.created_at, i18n.language)}
                onCheckAgain={() => polling.checkAgain(lecture.lecture_id)}
                onRename={() => setDialog({ kind: 'rename', lecture })}
                onDelete={() => setDialog({ kind: 'deleteLecture', lecture })}
                onReplace={() => openUpload({ replacing: lecture })}
              />
            ))}
          </ul>
        )}
      </section>

      {quizzes.rows.length > 0 && <QuizSection rows={quizzes.rows} className="content-enter" />}

      {/* Phones: "Upload lecture" stays at the bottom of the screen, above the safe area. In <body>, so
          the page's slide-in never moves it. The page ends with room for it, and toasts sit above it
          (index.css), so it never covers the last row or a toast. */}
      {createPortal(
        <div
          data-bottom-bar=""
          className="fixed inset-x-0 bottom-0 z-20 border-t border-outline-variant bg-surface px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:hidden"
        >
          <Button icon="upload" fullWidth onClick={() => openUpload()}>
            {t('lectures.upload.action')}
          </Button>
        </div>,
        document.body,
      )}

      {draggingFile && (
        <div
          aria-hidden="true"
          className="content-enter pointer-events-none fixed inset-3 z-40 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-surface/90 p-6 text-center font-headline text-headline-sm text-primary"
        >
          {t('lectures.upload.dropHere')}
        </div>
      )}

      {/* READY / FAILED found by polling. */}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      {quizForm.Form && usable > 0 && (
        <quizForm.Form {...quizForm.start} target={{ kind: 'exam', courseId, courseName: course.course_name, lectures: quizLectures }} onClose={quizForm.close} />
      )}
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
          // Back to My courses (a new history entry: Back shows this page's "being deleted" state, with Undo).
          onStarted={() => void navigate('/courses')}
        />
      )}
      {upload && (
        <UploadLectureDialog
          courseId={courseId}
          existingNames={names}
          request={upload}
          replacing={replacing?.lecture_name}
          onClose={() => setUpload(null)}
          onUploaded={(name, _, wasOpen) => {
            toast.show({ tone: 'success', message: t('lectures.upload.done', { name }) });
            if (!replacing) return setUpload(null);
            // The new file is saved: now the failed lecture it replaces goes (never before).
            replaceLecture({ courseId, lectureId: replacing.lecture_id, name: replacing.lecture_name });
            // Its row (and "Upload again", which opened the dialog) is gone: continue from the heading,
            // once the dialog is closed (the page behind it is inert until then).
            flushSync(() => setUpload(null));
            if (wasOpen) lecturesHeading.current?.focus();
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
            const { lecture_id: lectureId, lecture_name: name } = dialog.lecture;
            close();
            removeLecture({ courseId, lectureId, name });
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

/**
 * A lecture or course in its undo window, opened by its URL or Back: what is happening, and Undo
 * while it is still possible (the same Undo as its toast).
 */
export function DeletingNotice({ item }: { item: PendingDelete }) {
  const { t } = useTranslation();
  const key = deleteKey(item);
  const undoable = pendingDeletes.isUndoable(key);
  return (
    <Banner
      tone="warning"
      action={
        undoable ? (
          <Button variant="secondary" size="sm" icon="undo" onClick={() => pendingDeletes.undo(key)}>
            {t('lectures.delete.undo')}
          </Button>
        ) : undefined
      }
    >
      <p className="font-medium [overflow-wrap:anywhere]">
        {t(item.lectureId ? 'lecture.deleting.title' : 'course.deleting', { name: item.name })}
      </p>
      <p>{t(undoable ? 'lecture.deleting.undoable' : 'lecture.deleting.tooLate')}</p>
    </Banner>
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
