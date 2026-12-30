import { useQueries, useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Checkbox } from '../../shared/ui/Checkbox';
import { Icon } from '../../shared/ui/Icon';
import { Skeleton } from '../../shared/ui/Skeleton';
import { chooseLectures, lecturesIn, MAX_COURSES, MAX_LECTURES, type PlanDraft } from './draft';
import { courseLecturesQuery, coursesQuery, lectureStatusQuery, stateOf, type CourseRow, type LectureState } from './newPlanApi';
import { Fold } from '../../shared/ui/Fold';
import { CARD_CLASS, Notice, Retry } from './PlanFrame';
import { failedOnce } from './queries';

interface StepLecturesProps {
  draft: PlanDraft;
  onChange: (draft: PlanDraft) => void;
  isOpen: (courseId: string) => boolean;
  onToggle: (courseId: string) => void;
}

export function StepLectures({ draft, onChange, isOpen, onToggle }: StepLecturesProps) {
  const { t } = useTranslation();
  const courses = useQuery(coursesQuery);
  const full = draft.courses.length >= MAX_COURSES;
  let content;
  if (courses.data?.length === 0) {
    content = (
      <Notice icon="libraryBooks" title={t('newPlan.lectures.noCourses')} body={t('newPlan.lectures.noCoursesBody')}>
        <Link to="/courses" className={buttonClass({ className: 'min-h-11' })}>
          {t('newPlan.lectures.toCourses')}
        </Link>
      </Notice>
    );
  } else if (courses.data) {
    const only = courses.data.length === 1;
    content = (
      <ul className="flex flex-col gap-3">
        {courses.data.map((course) => (
          <Course
            key={course.course_id}
            course={course}
            draft={draft}
            // The only one is open from the start; a tap closes it like any other.
            open={isOpen(course.course_id) !== only}
            full={full && !draft.courses.some((other) => other.id === course.course_id)}
            onToggle={() => onToggle(course.course_id)}
            onChange={onChange}
          />
        ))}
      </ul>
    );
  } else if (failedOnce(courses)) {
    content = <Retry text={t('newPlan.lectures.coursesError')} busy={courses.isFetching} onRetry={() => void courses.refetch()} />;
  } else {
    content = (
      <div aria-busy="true" className="flex flex-col gap-3">
        <span role="status" className="sr-only">
          {t('common.loading')}
        </span>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-18 w-full" />
        ))}
      </div>
    );
  }
  return (
    <>
      <div>
        <h2 tabIndex={-1} className="font-headline text-headline-md text-on-surface outline-none">
          {t('newPlan.lectures.title')}
        </h2>
        <p className="mt-1 text-body-lg text-on-surface-variant">{t('newPlan.lectures.limits', { lectures: MAX_LECTURES, courses: MAX_COURSES })}</p>
      </div>
      {content}
    </>
  );
}

interface CourseProps {
  course: CourseRow;
  draft: PlanDraft;
  open: boolean;
  /** The plan has as many courses as it can, and this is not one of them. */
  full: boolean;
  onToggle: () => void;
  onChange: (draft: PlanDraft) => void;
}

function Course({ course, draft, open, full, onToggle, onChange }: CourseProps) {
  const { t } = useTranslation();
  const chosen = draft.courses.find((other) => other.id === course.course_id)?.lectures ?? [];
  const id = useId();
  // Loaded when it is opened for the first time, and then kept: closing glides over it.
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return (
    <li data-course={course.course_id} className={CARD_CLASS}>
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
          className="flex min-h-18 w-full items-center gap-3 rounded-md px-4 py-3 text-start transition-colors duration-(--motion-state) hover:bg-surface-container-low sm:px-6"
        >
          <span className="min-w-0 flex-1">
            <bdi dir={dirOf(course.course_name)} className="block text-body-lg font-medium text-on-surface [overflow-wrap:anywhere] text-align-match-parent">{course.course_name}</bdi>
            <span className={cn('block text-body-md', chosen.length ? 'font-medium text-primary' : 'text-on-surface-variant')}>
              {chosen.length ? t('newPlan.lectures.chosen', { chosen: chosen.length, total: course.lecture_count }) : t('courses.lectureCount', { count: course.lecture_count })}
            </span>
          </span>
          <Icon name="expandMore" size={24} className={cn('text-on-surface-variant transition-transform duration-(--motion-state)', open && 'rotate-180')} />
        </button>
      </h3>
      <Fold id={id} open={open}>
        {opened && <Lectures course={course} draft={draft} full={full} onChange={onChange} />}
      </Fold>
    </li>
  );
}

function Lectures({ course, draft, full, onChange }: Omit<CourseProps, 'open' | 'onToggle'>) {
  const { t } = useTranslation();
  const noteId = useId();
  const query = useQuery(courseLecturesQuery(course.course_id));
  // The list of a course does not follow a lecture that is being read; asking for the lecture itself does.
  const waiting = (query.data ?? []).filter((lecture) => stateOf(lecture.summary_status) === 'reading');
  const fresh = useQueries({ queries: waiting.map((lecture) => lectureStatusQuery(lecture.lecture_id)) });
  if (!query.data) {
    return (
      <div className="border-t border-outline-variant">
        {failedOnce(query) ? (
          <div className="p-4 sm:px-6">
            <Retry text={t('newPlan.lectures.error')} busy={query.isFetching} onRetry={() => void query.refetch()} />
          </div>
        ) : (
          // As high as what comes: the line of "select all", and a row for each lecture.
          <div aria-busy="true" className={cn('px-4 pb-2 sm:px-6', course.lecture_count > 1 ? 'pt-13' : 'pt-2')}>
            <span role="status" className="sr-only">
              {t('common.loading')}
            </span>
            {Array.from({ length: course.lecture_count }, (_, i) => (
              <div key={i} className="flex h-12 items-center">
                <Skeleton className="h-5 w-3/4" />
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
  const lectures = query.data.map((lecture) => {
    const status = fresh[waiting.indexOf(lecture)]?.data ?? lecture.summary_status;
    return { id: lecture.lecture_id, name: lecture.lecture_name, state: stateOf(status) };
  });
  if (!lectures.length) {
    return (
      <div className="flex flex-col items-start gap-3 border-t border-outline-variant p-4 sm:px-6">
        <p className="text-body-lg text-on-surface-variant">{t('newPlan.lectures.empty')}</p>
        <Link to={`/courses/${course.course_id}`} className={buttonClass({ variant: 'secondary', size: 'sm', className: 'min-h-11' })}>
          {t('newPlan.lectures.toCourse')}
        </Link>
      </div>
    );
  }
  const chosen = new Set(draft.courses.find((other) => other.id === course.course_id)?.lectures.map((lecture) => lecture.id));
  const room = full ? 0 : MAX_LECTURES - lecturesIn(draft);
  const choose = (ids: ReadonlySet<string>) =>
    onChange(chooseLectures(draft, { id: course.course_id, name: course.course_name }, lectures.filter((lecture) => ids.has(lecture.id)).map(({ id, name }) => ({ id, name }))));
  const ready = lectures.filter((lecture) => lecture.state === 'ready');
  const allChosen = ready.length > 0 && ready.every((lecture) => chosen.has(lecture.id));
  const missing = ready.filter((lecture) => !chosen.has(lecture.id)).length;
  const note = full ? t('newPlan.lectures.fullCourses', { max: MAX_COURSES }) : room <= 0 ? t('newPlan.lectures.full', { max: MAX_LECTURES }) : missing > room ? t('newPlan.lectures.room', { count: room }) : '';
  const all = ready.length > 1 && (allChosen || missing <= room);
  return (
    <fieldset className="min-w-0 border-t border-outline-variant">
      <legend className="sr-only">{course.course_name}</legend>
      <TopLine open={!!note || all} note={note} noteId={noteId}>
        {all && (
          <Button variant="ghost" size="sm" className="-me-3 min-h-11 shrink-0" onClick={() => choose(new Set(allChosen ? [] : ready.map((lecture) => lecture.id)))}>
            {t(allChosen ? 'newPlan.lectures.clear' : 'newPlan.lectures.all')}
          </Button>
        )}
      </TopLine>
      {/* The space above the first lecture, when that line is not there. */}
      <ul className={cn('pb-2 transition-[padding] duration-(--motion-enter) ease-state', !note && !all && 'pt-2')}>
        {lectures.map((lecture) => (
          <Lecture
            key={lecture.id}
            {...lecture}
            courseId={course.course_id}
            chosen={chosen.has(lecture.id)}
            full={room <= 0}
            noteId={note ? noteId : undefined}
            onToggle={() => {
              const next = new Set(chosen);
              if (!next.delete(lecture.id)) next.add(lecture.id);
              choose(next);
            }}
          />
        ))}
      </ul>
    </fieldset>
  );
}

/** Above the lectures: "select all", and what is said about the limits. Without either it takes no room. */
function TopLine({ open, note, noteId, children }: { open: boolean; note: string; noteId: string; children: ReactNode }) {
  // While it folds away it says what it said.
  const [last, setLast] = useState(note);
  if (open && last !== note) setLast(note);
  return (
    <Fold open={open}>
      <div className="flex min-h-13 items-center justify-between gap-3 px-4 sm:px-6">
        <p id={noteId} className="py-1.5 text-body-md text-on-surface-variant">
          {last}
        </p>
        {children}
      </div>
    </Fold>
  );
}

interface LectureProps {
  id: string;
  name: string;
  state: LectureState;
  courseId: string;
  chosen: boolean;
  /** The plan has no room for another one; `noteId` says so. */
  full: boolean;
  noteId: string | undefined;
  onToggle: () => void;
}

/** One lecture. One that is not ready says why it cannot be chosen, until it is. */
function Lecture({ name, state, courseId, chosen, full, noteId, onToggle }: LectureProps) {
  const { t } = useTranslation();
  const whyId = useId();
  // While it folds away it says what it said.
  const [why, setWhy] = useState(state);
  if (state !== 'ready' && why !== state) setWhy(state);
  return (
    <li>
      <Checkbox
        className="min-h-12 w-full px-4 py-2 text-body-lg! sm:px-6"
        checked={chosen}
        disabled={!chosen && (state !== 'ready' || full)}
        aria-describedby={cn(noteId, state !== 'ready' && whyId) || undefined}
        onChange={onToggle}
        label={
          <bdi dir={dirOf(name)} className="min-w-0 [overflow-wrap:anywhere] text-align-match-parent">
            {name}
          </bdi>
        }
      />
      {/* Outside the label: it is not dimmed with it. */}
      {/* Close to its lecture: the box itself moves up (-mt), because it cuts off whatever stands above it. Closed, it does
          not move, and the lecture below stays where it is. */}
      <Fold open={state !== 'ready'} className={cn('supports-[interpolate-size:allow-keywords]:transition-[height,visibility,margin]', state !== 'ready' && '-mt-4.5')}>
        {why !== 'ready' && (
          <p className="ps-[2.875rem] pe-4 py-2.5 text-body-md text-on-surface-variant sm:ps-[3.375rem]">
            <span id={whyId}>{t(`newPlan.lectures.${why}`)}</span>{' '}
            {why === 'failed' && (
              // 44 px high for a finger, in a line of text of the usual height (-my). The space around the text (py) is for it.
              <Link to={`/courses/${courseId}`} className="-my-2.5 inline-flex min-h-11 items-center rounded-sm text-primary underline decoration-outline underline-offset-4 hover:decoration-current focus-visible:-outline-offset-2">
                {t('newPlan.lectures.toCourse')}
              </Link>
            )}
          </p>
        )}
      </Fold>
    </li>
  );
}
