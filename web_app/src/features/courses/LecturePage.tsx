import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { formatLongDate } from '../../i18n/formatDate';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { cn } from '../../shared/lib/cn';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { isUuid } from '../../shared/lib/uuid';
import { ConfirmDeleteDialog } from '../../shared/ui/ConfirmDeleteDialog';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useToast } from '../../shared/ui/Toast';
import type { AskAboutState } from '../assistant/lecturePrompts';
import type { LectureStatus } from './api';
import { BackLabel, BackLinkTo, DeletingNotice } from './CoursePage';
import { COURSE_PAGE_CLASS } from './layout';
import { LectureFileCard } from './LectureFileCard';
import { LectureStatusChip, rowStatusOf } from './LectureStatusChip';
import { lectureWatch } from './lectureWatch';
import { pendingDeletes } from './pendingDeletes';
import { useCourseLectures } from './queries';
import { lectureReason, typeNames } from '../quizzes/fileTypes';
import { QuizSection } from './QuizSection';
import { preloadQuizzes, useQuizForm, useQuizRows, useQuizStart } from './quizParts';
import { Menu } from '../../shared/ui/Menu';
import { RenameLectureDialog } from './RenameLectureDialog';
import { SummaryPanel } from './SummaryPanel';
import { UploadLectureDialog, type UploadRequest } from './UploadLectureDialog';
import { useUndoableDelete } from './useUndoableDelete';
import { useWideLayout } from './useWideLayout';
import { useLecturePolling } from './useLecturePolling';
import { useReplaceLecture } from './useReplaceLecture';

/** So the click does not wait for the page's code. If it cannot be loaded now, the click tries again. */
const preloadAssistant = () => void import('../assistant/assistantChunk').catch(() => {});

/**
 * /courses/:courseId/lectures/:lectureId. Keyed by both ids: switching lectures unmounts the old
 * one (its PDF is destroyed, downloads aborted, object URLs revoked).
 */
export function LecturePage() {
  const { courseId = '', lectureId = '' } = useParams();
  return <LecturePageContent key={`${courseId}/${lectureId}`} courseId={courseId} lectureId={lectureId} />;
}

/**
 * Everything comes from the course's lecture list (the same query as the course page), not from
 * GET /api/lectures/<id>/: that call can wait up to 60 s on the Summarizer while a lecture is
 * PROCESSING. It is used only for status checks, by the same poller as the course page.
 */
function LecturePageContent({ courseId, lectureId }: { courseId: string; lectureId: string }) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const toast = useToast();
  const navigate = useNavigate();
  const validIds = isUuid(courseId) && isUuid(lectureId);
  const query = useCourseLectures(courseId, validIds);
  const hidden = useSyncExternalStore(pendingDeletes.subscribe, pendingDeletes.getSnapshot);
  const removeLecture = useUndoableDelete();
  const [renaming, setRenaming] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [replacing, setReplacing] = useState<UploadRequest | null>(null);
  const [viewerSlot, setViewerSlot] = useState<HTMLDivElement | null>(null);
  // From 1200 px the viewer opens full width above both columns; below, inside the file card.
  const wide = useWideLayout();
  const replaceLecture = useReplaceLecture();
  // Open here: its summary turning ready is shown on this page (no "summary ready" toast).
  useEffect(() => lectureWatch.view(lectureId), [lectureId]);
  // Content that replaces the loading skeleton fades in (content from the cache does not).
  const contentEnter = useContentEnter(!!query.data);
  const [announcement, setAnnouncement] = useState('');
  // The PDF thumbnail waits for the summary (SummaryPanel says when it has settled).
  /** The state this visit began with: the question button fades in only when the lecture turned ready later. */
  const [openedAs, setOpenedAs] = useState<LectureStatus | null>(null);
  const [summarySettled, setSummarySettled] = useState(false);
  const quizForm = useQuizForm(useQuizStart());

  const lecture = query.data?.lectures.find((l) => l.lecture_id === lectureId);
  if (lecture && openedAs === null) setOpenedAs(lecture.summary_status);
  // This lecture, or its whole course, waiting for its DELETE (undo window).
  const deleting = hidden.get(lectureId) ?? hidden.get(courseId);
  const quizzes = useQuizRows({ lectureId }, !!lecture && !deleting);
  // Under 1200 px the quizzes are above the summary, or below it when they arrive once it can be read:
  // nothing being read moves down. In the side column they move nothing.
  const [quizPlace, setQuizPlace] = useState<'above' | 'below' | null>(null);
  if (quizzes.rows.length > 0 && quizPlace === null) setQuizPlace(summarySettled ? 'below' : 'above');
  const polled = useMemo(() => (lecture && !deleting ? [lecture] : []), [lecture, deleting]);
  const polling = useLecturePolling(
    courseId,
    polled,
    (found, status: LectureStatus) =>
      setAnnouncement(t(status === 'READY' ? 'lectures.announce.ready' : 'lectures.announce.failed', { name: found.lectureName })),
    'lecture',
  );
  const courseMissing = isApiError(query.error) && query.error.status === 404 && !query.data;
  if (!validIds || courseMissing) return <LectureNotFound backTo="/courses" label={t('course.back')} />;

  if (!query.data) {
    return (
      <div className={COURSE_PAGE_CLASS}>
        {query.isError ? (
          <Banner
            tone="error"
            action={
              <Button variant="secondary" size="sm" icon="refresh" loading={query.isFetching} onClick={() => void query.refetch()}>
                {t('common.retry')}
              </Button>
            }
          >
            <p className="font-medium">{t('lecture.loadError')}</p>
            <p>{errorText(describeError(query.error))}</p>
          </Banner>
        ) : (
          <div aria-busy="true" className="flex flex-col gap-6">
            <span className="sr-only" role="status">
              {t('lecture.loading')}
            </span>
            <Skeleton className="h-8 w-40" />
            <div className="flex flex-col gap-3 rounded-md border border-outline-variant bg-surface p-6">
              <Skeleton className="h-7 w-1/2" />
              <Skeleton className="h-4 w-1/4" />
              <Skeleton className="mt-2 h-11 w-56 max-w-full" />
              <Skeleton className="h-11 w-56 max-w-full sm:hidden" />
            </div>
            <div className="flex flex-col gap-3 rounded-md border border-outline-variant bg-surface p-6">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-11/12" />
              <Skeleton className="h-4 w-4/5" />
            </div>
          </div>
        )}
      </div>
    );
  }

  const course = query.data.course;
  const courseUrl = `/courses/${courseId}`;
  const backProps = { label: t('lecture.backTo'), name: course.course_name, fullLabel: t('lecture.back', { name: course.course_name }) };
  const back = <BackLinkTo to={courseUrl} {...backProps} />;

  if (deleting) {
    return (
      <div className={COURSE_PAGE_CLASS}>
        {back}
        <DeletingNotice item={deleting} />
      </div>
    );
  }

  // Unknown here: deleted, never existed, or a lecture of another course.
  if (!lecture) return <LectureNotFound backTo={courseUrl} {...backProps} />;

  const status = rowStatusOf(lecture, polling);
  const name = lecture.lecture_name;
  const noQuiz = lectureReason(lecture);
  const quizSection = quizzes.rows.length > 0 && <QuizSection rows={quizzes.rows} lectureName={name} className="content-enter" />;
  const besideFile = wide || quizPlace === 'above';
  const otherNames = query.data.lectures.filter((l) => l.lecture_id !== lectureId && !hidden.has(l.lecture_id)).map((l) => l.lecture_name);

  return (
    <div className={COURSE_PAGE_CLASS}>
      {back}

      {/* Same order as the course page: the name, then the date and the state; Rename and Delete in
          "⋯". On phones the state always has its own line: next to the written-out date a long state
          wrapped and a short one did not, so the page moved when the summary turned ready. */}
      <section
        aria-labelledby="lecture-title"
        className={cn('rounded-md border border-outline-variant bg-surface p-6', contentEnter)}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="lecture-title" className="font-headline text-headline-md text-on-surface [overflow-wrap:anywhere] sm:text-headline-lg">
              {name}
            </h2>
            <div className="mt-2 flex flex-col items-start gap-x-4 gap-y-1 sm:flex-row sm:flex-wrap sm:items-center">
              <p className="text-body-md text-on-surface-variant">
                {t('lectures.uploadedOn', { date: formatLongDate(lecture.created_at, i18n.language) })}
              </p>
              <LectureStatusChip status={status} />
            </div>
          </div>
          <Menu
            label={t('common.optionsFor', { name })}
            className="-me-2 shrink-0"
            items={[
              { label: t('lectures.rename.action'), icon: 'edit', onSelect: () => setRenaming(true) },
              { label: t('courses.card.delete'), icon: 'delete', onSelect: () => setConfirmingDelete(true), danger: true },
            ]}
          />
        </div>
        {/* While the summary is prepared its line keeps the ask button's place, so nothing below moves when
            it is ready, or has failed. A quiz is made from the file, so it does not wait for the summary. */}
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          {!noQuiz && (
            <Button icon="quiz" className="min-h-11" loading={quizForm.opening} onPointerEnter={preloadQuizzes} onFocus={preloadQuizzes} onClick={() => void quizForm.open()}>
              {t('lecture.quiz.action')}
            </Button>
          )}
          {(status !== 'FAILED' || openedAs !== 'FAILED') && (
            <div className="flex min-h-11 items-center">
              {status === 'READY' ? (
                <Button
                  variant="secondary"
                  icon="forum"
                  className={cn('min-h-11 max-sm:w-full max-sm:px-2', openedAs !== 'READY' && 'content-enter')}
                  onPointerEnter={preloadAssistant}
                  onFocus={preloadAssistant}
                  onClick={() => void navigate('/assistant', { state: { askAbout: name } satisfies AskAboutState })}
                >
                  {t('lecture.ask')}
                </Button>
              ) : status === 'FAILED' ? null : (
                <p className="text-body-md text-on-surface-variant">{t('lecture.askLater')}</p>
              )}
            </div>
          )}
          {noQuiz && <p className="text-body-md text-on-surface-variant">{t(`lecture.quiz.${noQuiz}`, { types: typeNames('lecture', i18n.language) })}</p>}
        </div>
      </section>

      {/* "Open": the PDF viewer, full width above the columns (empty, it takes no room). */}
      <div ref={setViewerSlot} className="scroll-mt-24 empty:hidden" />

      {/* Under 1200 px one column: the file card (compact, fixed height from the first paint, so the
          summary arriving never moves it) above the summary. From 1200 px two columns, both right
          under the header: the summary in the main one, the file card in a narrow side column
          (inline end) that stays in view while reading. The card comes first in the DOM, as it is
          shown under 1200 px, so the keyboard order matches what is seen there. */}
      <div className={cn('flex flex-col gap-6 wide:grid wide:grid-cols-[minmax(0,1fr)_18rem] wide:items-start', contentEnter)}>
        {/* With quizzes under it the side column is taller than most windows, so it scrolls with the page. */}
        <div className={cn('flex min-w-0 flex-col gap-6 wide:col-start-2 wide:row-start-1', !quizSection && 'wide:tall:sticky wide:tall:top-24')}>
          <LectureFileCard lecture={lecture} thumbnailAllowed={summarySettled} viewerSlot={wide ? viewerSlot : null} />
          {besideFile && quizSection}
        </div>
        <SummaryPanel
          className="wide:col-start-1 wide:row-start-1"
          courseId={courseId}
          lectureId={lectureId}
          lectureName={name}
          status={status}
          uploadedAt={lecture.created_at}
          onCheckAgain={() => polling.checkAgain(lectureId)}
          onReplace={() => setReplacing({})}
          onSettled={() => setSummarySettled(true)}
        />
        {!besideFile && quizSection}
      </div>

      {/* READY / FAILED found by polling. */}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      {quizForm.Form && !noQuiz && (
        <quizForm.Form {...quizForm.start} target={{ kind: 'lecture', courseId, lecture: { id: lectureId, name } }} onClose={quizForm.close} />
      )}
      {confirmingDelete && (
        <ConfirmDeleteDialog
          name={name}
          body={t('lectures.delete.confirmBody')}
          onClose={() => setConfirmingDelete(false)}
          onConfirm={() => {
            setConfirmingDelete(false);
            removeLecture({ courseId, lectureId, name });
            void navigate(courseUrl);
          }}
        />
      )}
      {replacing && (
        <UploadLectureDialog
          courseId={courseId}
          existingNames={otherNames}
          request={replacing}
          replacing={name}
          onClose={() => setReplacing(null)}
          onUploaded={(newName, newId) => {
            toast.show({ tone: 'success', message: t('lectures.upload.done', { name: newName }) });
            // The new file is saved: now this lecture goes, and the page moves to the new one.
            replaceLecture({ courseId, lectureId, name });
            // Closed first: while open, the dialog's "leave during an upload?" guard would block this.
            flushSync(() => setReplacing(null));
            void navigate(newId ? `${courseUrl}/lectures/${newId}` : courseUrl, { replace: true });
          }}
          onCancelledAfterSend={(sentName) => toast.show({ message: t('lectures.upload.cancelledAfterSend', { name: sentName }) })}
        />
      )}
      {renaming && (
        <RenameLectureDialog
          courseId={courseId}
          lecture={lecture}
          otherNames={otherNames}
          onClose={() => setRenaming(false)}
          onRenamed={(newName) => {
            setRenaming(false);
            toast.show({ tone: 'success', message: t('lectures.rename.done', { name: newName }) });
          }}
        />
      )}
    </div>
  );
}

function LectureNotFound({ backTo, label, name, fullLabel }: { backTo: string; label: string; name?: string; fullLabel?: string }) {
  const { t } = useTranslation();
  return (
    <div className={COURSE_PAGE_CLASS}>
      <div className="flex flex-col items-center gap-4 rounded-md border border-outline-variant bg-surface p-8 text-center sm:p-12">
        <span className="flex size-14 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
          <Icon name="searchOff" size={28} />
        </span>
        <h2 className="font-headline text-headline-md text-on-surface">{t('lecture.notFound.title')}</h2>
        <p className="max-w-md text-body-lg text-on-surface-variant">{t('lecture.notFound.body')}</p>
        <Link to={backTo} aria-label={name === undefined ? undefined : fullLabel} className={buttonClass({ className: 'mt-2 max-w-full' })}>
          <BackLabel label={label} name={name} />
        </Link>
      </div>
    </div>
  );
}
