import { useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { cn } from '../../shared/lib/cn';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { ConfirmDeleteDialog } from '../../shared/ui/ConfirmDeleteDialog';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useToast } from '../../shared/ui/Toast';
import type { LectureStatus } from './api';
import { BackLabel, BackLinkTo } from './CoursePage';
import { COURSE_PAGE_CLASS } from './layout';
import { LectureFileCard } from './LectureFileCard';
import { canCheckAgain, LectureStatusChip, rowStatusOf } from './LectureStatusChip';
import { isUuid } from './names';
import { pendingDeletes } from './pendingDeletes';
import { useCourseLectures } from './queries';
import { RenameLectureDialog } from './RenameLectureDialog';
import { SummaryPanel } from './SummaryPanel';
import { useLectureDelete } from './useLectureDelete';
import { useLecturePolling } from './useLecturePolling';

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
  const removeLecture = useLectureDelete();
  const [renaming, setRenaming] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // Content that replaces the loading skeleton fades in (content from the cache does not).
  const contentEnter = useContentEnter(!!query.data);
  const [announcement, setAnnouncement] = useState('');
  // The PDF thumbnail waits for the summary (SummaryPanel says when it has settled).
  const [summarySettled, setSummarySettled] = useState(false);

  const lecture = query.data?.lectures.find((l) => l.lecture_id === lectureId);
  const deleting = hidden.get(lectureId);
  const polled = useMemo(() => (lecture && !deleting ? [lecture] : []), [lecture, deleting]);
  const polling = useLecturePolling(courseId, polled, (found, status: LectureStatus) =>
    setAnnouncement(t(status === 'READY' ? 'lectures.announce.ready' : 'lectures.announce.failed', { name: found.lectureName })),
  );
  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar-u-nu-latn' : 'en', { dateStyle: 'medium' }),
    [i18n.language],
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
    const undoable = pendingDeletes.isUndoable(lectureId);
    return (
      <div className={COURSE_PAGE_CLASS}>
        {back}
        <Banner
          tone="warning"
          action={
            undoable ? (
              <Button variant="secondary" size="sm" onClick={() => pendingDeletes.undo(lectureId)}>
                {t('lectures.delete.undo')}
              </Button>
            ) : undefined
          }
        >
          <p className="font-medium [overflow-wrap:anywhere]">{t('lecture.deleting.title', { name: deleting.lectureName })}</p>
          <p>{t(undoable ? 'lecture.deleting.undoable' : 'lecture.deleting.tooLate')}</p>
        </Banner>
      </div>
    );
  }

  // Unknown here: deleted, never existed, or a lecture of another course.
  if (!lecture) return <LectureNotFound backTo={courseUrl} {...backProps} />;

  const status = rowStatusOf(lecture, polling);
  const name = lecture.lecture_name;
  const otherNames = query.data.lectures.filter((l) => l.lecture_id !== lectureId && !hidden.has(l.lecture_id)).map((l) => l.lecture_name);

  return (
    <div className={COURSE_PAGE_CLASS}>
      {back}

      <section
        aria-labelledby="lecture-title"
        className={cn(
          'flex flex-col gap-4 rounded-md border border-outline-variant bg-surface p-6 sm:flex-row sm:items-start sm:justify-between',
          contentEnter,
        )}
      >
        <div className="min-w-0">
          <h2 id="lecture-title" className="font-headline text-headline-md text-on-surface [overflow-wrap:anywhere]">
            {name}
          </h2>
          <p className="mt-1 text-body-md text-on-surface-variant">
            {t('lectures.uploadedOn', { date: dateFormat.format(new Date(lecture.created_at)) })}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <LectureStatusChip status={status} />
            {canCheckAgain(status) && (
              <Button variant="ghost" size="sm" icon="refresh" onClick={() => polling.checkAgain(lectureId)}>
                {t('lectures.checkAgain')}
              </Button>
            )}
          </div>
        </div>
        <div className="-ms-3 flex shrink-0 flex-wrap items-center gap-1 sm:ms-0">
          <Button variant="ghost" size="sm" icon="edit" onClick={() => setRenaming(true)}>
            {t('lectures.rename.action')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon="delete"
            onClick={() => setConfirmingDelete(true)}
          >
            {t('courses.card.delete')}
          </Button>
        </div>
      </section>

      <div className={cn('flex flex-col gap-6', contentEnter)}>
        <LectureFileCard lecture={lecture} thumbnailAllowed={summarySettled} />
        <SummaryPanel courseId={courseId} lectureId={lectureId} lectureName={name} status={status} onSettled={() => setSummarySettled(true)} />
      </div>

      {/* READY / FAILED found by polling. */}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      {confirmingDelete && (
        <ConfirmDeleteDialog
          name={name}
          body={t('lectures.delete.confirmBody')}
          onClose={() => setConfirmingDelete(false)}
          onConfirm={() => {
            setConfirmingDelete(false);
            removeLecture({ courseId, lectureId, lectureName: name });
            void navigate(courseUrl);
          }}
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
