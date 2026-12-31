import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { formatLongDate } from '../../i18n/formatDate';
import { isApiError } from '../../shared/api/errors';
import { cn } from '../../shared/lib/cn';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { Menu, type MenuItem } from '../../shared/ui/Menu';
import { Spinner } from '../../shared/ui/Spinner';
import { useToast } from '../../shared/ui/Toast';
import { canCheckAgain, CourseFormDialog, downloadName, LectureStatusChip, RenameLectureDialog, saveBlob, UploadLectureDialog, type RowStatus, type UploadRequest } from '../courses/coursesChunk';
import { deleteCourse, deleteLecture, editCourse, extensionOf, getLectureFile, renameLecture, uploadLecture, useCourse, useLectures, useRefreshCourses, type AdminCourse, type AdminLecture } from './courseApi';
import { DeleteQuestion, useSaying } from './courseParts';
import { LectureFile } from './LectureFile';
import { CARD_CLASS, Loaded, useProblemText } from './parts';
import { useCan } from './permissions';
import { useLectureChecks } from './useLectureChecks';

/** /admin/students/:studentId/courses/:courseId */
export function CoursePage() {
  const { t } = useTranslation();
  const { studentId = '', courseId = '' } = useParams();
  const { state } = useLocation();
  const can = useCan()('VIEW_COURSES');
  const query = useCourse(studentId, courseId);
  const enter = useContentEnter(!!query.data);
  const student = `/admin/students/${query.data?.student_id ?? studentId}`;
  const gone = isApiError(query.error) && query.error.status === 404;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link to={student} state={state} className="inline-flex items-center gap-1.5 self-start rounded-sm py-1 text-label-lg text-primary hover:underline">
        <Icon name="arrowBack" size={18} />
        {t('adminPanel.courses.back')}
      </Link>
      {gone ? (
        <p className="py-8 text-center text-body-lg text-on-surface-variant">{t('course.notFound.title')}</p>
      ) : (
        <Loaded query={query} can={can} down={t('adminPanel.courses.down')}>
          {query.data && (
            <div className={cn('flex flex-col gap-6', enter)}>
              <Header course={query.data} student={student} />
              <Lectures key={courseId} course={query.data} />
            </div>
          )}
        </Loaded>
      )}
    </div>
  );
}

function Header({ course, student }: { course: AdminCourse; student: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const toast = useToast();
  const saying = useSaying();
  const refresh = useRefreshCourses();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [open, setOpen] = useState<'edit' | 'delete'>();
  const close = () => setOpen(undefined);
  const { course_id: id, course_name: name, course_teacher: teacher } = course;
  return (
    <section aria-labelledby="course-name" className={cn(CARD_CLASS, 'flex flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6')}>
      <div className="min-w-0 flex-1 basis-60">
        <h2 id="course-name" dir="auto" className="font-headline text-headline-sm text-on-surface text-align-match-parent [overflow-wrap:anywhere]">
          {name}
        </h2>
        <p className="mt-1 text-body-md text-on-surface-variant [overflow-wrap:anywhere]">
          {teacher && <><bdi>{teacher}</bdi> · </>}
          <span>{t('courses.lectureCount', { count: course.lecture_count })}</span>
        </p>
      </div>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {can('EDIT_COURSES') && (
          <Button variant="secondary" icon="edit" onClick={() => setOpen('edit')} aria-label={t('courses.card.editLabel', { name })} className="min-h-11">
            {t('courses.card.edit')}
          </Button>
        )}
        {can('DELETE_COURSES') && (
          <Button variant="dangerOutline" icon="delete" onClick={() => setOpen('delete')} aria-label={t('courses.card.deleteLabel', { name })} className="min-h-11">
            {t('courses.card.delete')}
          </Button>
        )}
      </div>
      {open === 'edit' && can('EDIT_COURSES') && (
        <CourseFormDialog
          course={course}
          save={saying(async (input) => (await editCourse(id, input), refresh.all()))}
          onClose={close}
          onSaved={(saved) => {
            close();
            toast.show({ tone: 'success', message: t('courses.form.updated', { name: saved }) });
          }}
        />
      )}
      {open === 'delete' && (
        <DeleteQuestion
          name={name}
          body={t('adminPanel.courses.deleteCourse')}
          send={() => deleteCourse(id)}
          onDeleted={() => {
            void refresh.withoutCourse(course);
            toast.show({ tone: 'success', message: t('courses.delete.done', { name }) });
            void navigate(student, { replace: true, state });
          }}
          onClose={close}
        />
      )}
    </section>
  );
}

type Open = { kind: 'rename' | 'delete'; lecture: AdminLecture } | null;
const NONE: AdminLecture[] = [];

function Lectures({ course }: { course: AdminCourse }) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const toast = useToast();
  const saying = useSaying();
  const refresh = useRefreshCourses();
  const query = useLectures(course.course_id);
  const lectures = query.data ?? NONE;
  const [open, setOpen] = useState<Open>(null);
  const [upload, setUpload] = useState<UploadRequest | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const checks = useLectureChecks(lectures, (lecture) =>
    setAnnouncement(t(lecture.summary_status === 'READY' ? 'lectures.announce.ready' : 'lectures.announce.failed', { name: lecture.lecture_name })),
  );
  const download = useDownload();
  const close = () => setOpen(null);
  const names = (except?: AdminLecture) => lectures.filter((one) => one !== except).map((one) => one.lecture_name);
  const opened = lectures.find((one) => one.lecture_id === file);
  const closeFile = () => {
    setFile(null);
    requestAnimationFrame(() => document.getElementById(`open-${file}`)?.focus());
  };
  const said = (message: string) => toast.show({ tone: 'success', message });

  return (
    <section aria-labelledby="lectures-title" className={CARD_CLASS}>
      <header className="flex min-h-15 flex-wrap items-center justify-between gap-3 border-b border-outline-variant px-4 py-2 sm:px-6">
        <h3 id="lectures-title" ref={heading} tabIndex={-1} className="font-headline text-headline-sm text-on-surface outline-none">
          {t('lectures.title')}
        </h3>
        {can('CREATE_COURSES') && query.data && (
          <Button icon="upload" onClick={() => setUpload((now) => ({ ...now }))} className="min-h-11">
            {t('lectures.upload.action')}
          </Button>
        )}
      </header>
      {opened && <LectureFile key={opened.lecture_id} lecture={opened} onClose={closeFile} />}
      {query.data ? (
        lectures.length ? (
          <ul aria-labelledby="lectures-title" className="divide-y divide-outline-variant">
            {lectures.map((lecture) => (
              <LectureRow
                key={lecture.lecture_id}
                lecture={lecture}
                status={checks.statusOf(lecture)}
                date={formatLongDate(lecture.created_at, i18n.language)}
                downloading={download.busy === lecture.lecture_id}
                onCheckAgain={() => checks.checkAgain(lecture.lecture_id)}
                onOpen={() => setFile(lecture.lecture_id)}
                items={[
                  ...(lecture.has_file ? [{ label: t('lecture.file.download'), icon: 'download', onSelect: () => void download.start(lecture) } as const] : []),
                  ...(can('EDIT_COURSES') ? [{ label: t('lectures.rename.action'), icon: 'edit', onSelect: () => setOpen({ kind: 'rename', lecture }) } as const] : []),
                  ...(can('DELETE_COURSES') ? [{ label: t('courses.card.delete'), icon: 'delete', onSelect: () => setOpen({ kind: 'delete', lecture }), danger: true } as const] : []),
                ]}
              />
            ))}
          </ul>
        ) : (
          <p className="px-4 py-8 text-center text-body-md text-on-surface-variant sm:px-6">{t('courses.card.noLectures')}</p>
        )
      ) : (
        <Loaded query={query} can inCard>
          {null}
        </Loaded>
      )}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      {upload && can('CREATE_COURSES') && (
        <UploadLectureDialog
          request={upload}
          courseId={course.course_id}
          existingNames={names()}
          send={saying(uploadLecture)}
          refresh={refresh.all}
          onClose={() => setUpload(null)}
          onUploaded={(name) => {
            setUpload(null);
            said(t('lectures.upload.done', { name }));
          }}
          onCancelledAfterSend={(name) => toast.show({ message: t('lectures.upload.cancelledAfterSend', { name }) })}
        />
      )}
      {open?.kind === 'rename' && can('EDIT_COURSES') && (
        <RenameLectureDialog
          courseId={course.course_id}
          lecture={open.lecture}
          otherNames={names(open.lecture)}
          save={saying(async (name) => (await renameLecture(course.course_id, open.lecture.lecture_id, name), refresh.all()))}
          onClose={close}
          onRenamed={(name) => {
            close();
            said(t('lectures.rename.done', { name }));
          }}
        />
      )}
      {open?.kind === 'delete' && (
        <DeleteQuestion
          name={open.lecture.lecture_name}
          body={t('adminPanel.courses.deleteLecture')}
          send={() => deleteLecture(course.course_id, open.lecture.lecture_id)}
          onDeleted={() => {
            void refresh.withoutLecture(open.lecture);
            close();
            said(t('lectures.delete.done', { name: open.lecture.lecture_name }));
            requestAnimationFrame(() => heading.current?.focus({ preventScroll: true })); // its row is gone; an open file is between the two
          }}
          onClose={close}
        />
      )}
    </section>
  );
}

interface LectureRowProps {
  lecture: AdminLecture;
  status: RowStatus;
  date: string;
  downloading: boolean;
  onCheckAgain: () => void;
  onOpen: () => void;
  items: MenuItem[];
}

function LectureRow({ lecture, status, date, downloading, onCheckAgain, onOpen, items }: LectureRowProps) {
  const { t } = useTranslation();
  const name = lecture.lecture_name;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4 ps-4 pe-2 sm:ps-6 sm:pe-4">
      <div className="min-w-0 basis-full md:basis-0 md:grow">
        <p dir="auto" className="text-body-lg font-medium text-on-surface text-align-match-parent [overflow-wrap:anywhere]">
          {name}
        </p>
        <p className="mt-0.5 text-body-sm text-on-surface-variant">{t('lectures.uploadedOn', { date })}</p>
        {!lecture.has_file && <p className="mt-1 text-body-sm text-on-surface-variant">{t('lecture.file.missing.title')}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <LectureStatusChip status={status} />
        {canCheckAgain(status) && (
          <Button variant="ghost" size="sm" icon="refresh" onClick={onCheckAgain} aria-label={t('lectures.checkAgainLabel', { name })}>
            {t('lectures.checkAgain')}
          </Button>
        )}
      </div>
      <div className="ms-auto flex items-center gap-1">
        {downloading && (
          <span role="status" className="flex items-center gap-2 px-2 text-body-sm text-on-surface-variant">
            <Spinner />
            {t('lecture.file.downloading')}
          </span>
        )}
        {lecture.has_file && !downloading && (
          <Button id={`open-${lecture.lecture_id}`} variant="tonal" size="sm" onClick={onOpen} aria-label={t('lectures.openLabel', { name })}>
            {t('lectures.open')}
          </Button>
        )}
        {items.length > 0 && <Menu label={t('common.optionsFor', { name })} items={items} />}
      </div>
    </li>
  );
}

/** Saves a file under the name of its lecture. One at a time; leaving the page stops it. */
function useDownload() {
  const { t } = useTranslation();
  const toast = useToast();
  const problem = useProblemText();
  const [busy, setBusy] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  const start = async ({ course_id: courseId, lecture_id: id, lecture_name: name }: AdminLecture) => {
    running.current?.abort();
    const mine = (running.current = new AbortController());
    setBusy(id);
    try {
      const file = await getLectureFile(courseId, id, { signal: mine.signal, download: true });
      if (!mine.signal.aborted) saveBlob(file, downloadName(name, extensionOf(file)));
    } catch (error) {
      if (!mine.signal.aborted) toast.show({ tone: 'error', message: t('lecture.file.downloadFailed', { reason: problem(error) }) });
    }
    if (running.current === mine) setBusy(null);
  };
  return { busy, start };
}
