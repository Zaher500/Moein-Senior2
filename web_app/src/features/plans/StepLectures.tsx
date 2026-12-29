import { useQueries, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { useNow } from '../../shared/lib/useNow';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Checkbox } from '../../shared/ui/Checkbox';
import { Icon } from '../../shared/ui/Icon';
import { Skeleton } from '../../shared/ui/Skeleton';
import { chooseLectures, lecturesIn, MAX_COURSES, MAX_LECTURES, type PlanDraft } from './draft';
import { courseLecturesQuery, coursesQuery, lectureStatusQuery, type CourseRow, type LectureRow } from './newPlanApi';
import { CARD_CLASS, Notice, Retry } from './PlanFrame';
import { failedOnce } from './queries';

/** A lecture is usually ready long before this. Then it may never be. */
const STUCK_AFTER_MS = 10 * 60_000;

/** The plan is made from the text of a lecture, which is there before its summary. So a lecture that failed, or never ended, may still work. */
export function usability({ summary_status, created_at }: Pick<LectureRow, 'summary_status' | 'created_at'>, now: number): 'ready' | 'unsure' | 'preparing' {
  if (summary_status === 'READY') return 'ready';
  return summary_status === 'FAILED' || now - Date.parse(created_at) > STUCK_AFTER_MS ? 'unsure' : 'preparing';
}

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
            <bdi className="block text-body-lg font-medium text-on-surface [overflow-wrap:anywhere]">{course.course_name}</bdi>
            <span className={cn('block text-body-md', chosen.length ? 'font-medium text-primary' : 'text-on-surface-variant')}>
              {chosen.length ? t('newPlan.lectures.chosen', { chosen: chosen.length, total: course.lecture_count }) : t('courses.lectureCount', { count: course.lecture_count })}
            </span>
          </span>
          <Icon name="expandMore" size={24} className={cn('text-on-surface-variant transition-transform duration-(--motion-state)', open && 'rotate-180')} />
        </button>
      </h3>
      {/* A browser that cannot animate to "auto" (interpolate-size) opens it at once. */}
      <div id={id} className={cn('overflow-hidden transition-[height,visibility] duration-(--motion-enter) ease-state [interpolate-size:allow-keywords]', open ? 'h-auto' : 'invisible h-0')}>
        {opened && <Lectures course={course} draft={draft} full={full} onChange={onChange} />}
      </div>
    </li>
  );
}

function Lectures({ course, draft, full, onChange }: Omit<CourseProps, 'open' | 'onToggle'>) {
  const { t } = useTranslation();
  const now = useNow(30_000);
  const noteId = useId();
  const query = useQuery(courseLecturesQuery(course.course_id));
  // The list of a course does not follow a lecture that is being prepared; asking for the lecture itself does.
  const waiting = (query.data ?? []).filter((lecture) => lecture.summary_status === 'PROCESSING' || lecture.summary_status === 'PENDING');
  const fresh = useQueries({ queries: waiting.map((lecture) => lectureStatusQuery(lecture.lecture_id)) });
  if (!query.data) {
    return (
      <div className="border-t border-outline-variant">
        {failedOnce(query) ? (
          <div className="p-4 sm:px-6">
            <Retry text={t('newPlan.lectures.error')} busy={query.isFetching} onRetry={() => void query.refetch()} />
          </div>
        ) : (
          // As high as what comes: a line of text, and a row for each lecture.
          <div aria-busy="true" className="px-4 pt-13 pb-2 sm:px-6">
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
    return { id: lecture.lecture_id, name: lecture.lecture_name, state: usability({ ...lecture, summary_status: status }, now) };
  });
  const toCourse = (
    <Link to={`/courses/${course.course_id}`} className={buttonClass({ variant: 'secondary', size: 'sm', className: 'min-h-11' })}>
      {t('newPlan.lectures.toCourse')}
    </Link>
  );
  if (lectures.every((lecture) => lecture.state === 'preparing')) {
    return (
      <div className="flex flex-col items-start gap-3 border-t border-outline-variant p-4 sm:px-6">
        <p className="text-body-lg text-on-surface-variant">{t(lectures.length ? 'newPlan.lectures.allPreparing' : 'newPlan.lectures.empty')}</p>
        {toCourse}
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
  return (
    <fieldset className="min-w-0 border-t border-outline-variant">
      <legend className="sr-only">{course.course_name}</legend>
      <div className="flex min-h-13 items-center justify-between gap-3 px-4 pt-1 sm:px-6">
        <p id={noteId} className="text-body-md text-on-surface-variant">
          {note}
        </p>
        {ready.length > 1 && (allChosen || missing <= room) && (
          <Button variant="ghost" size="sm" className="-me-3 min-h-11 shrink-0" onClick={() => choose(new Set(allChosen ? [...chosen].filter((id) => !ready.some((lecture) => lecture.id === id)) : [...chosen, ...ready.map((lecture) => lecture.id)]))}>
            {t(allChosen ? 'newPlan.lectures.clear' : 'newPlan.lectures.all')}
          </Button>
        )}
      </div>
      <ul className="pb-2">
        {lectures.map(({ id, name, state }) => {
          const on = chosen.has(id);
          return (
            <li key={id}>
              <Checkbox
                className="min-h-12 w-full px-4 py-2 text-body-lg! sm:px-6"
                checked={on}
                disabled={!on && (state === 'preparing' || room <= 0)}
                aria-describedby={cn(note && noteId, state !== 'ready' && `${noteId}-${id}`) || undefined}
                onChange={() => {
                  const next = new Set(chosen);
                  if (!next.delete(id)) next.add(id);
                  choose(next);
                }}
                label={
                  <bdi dir={dirOf(name)} className="min-w-0 [overflow-wrap:anywhere] text-align-match-parent">
                    {name}
                  </bdi>
                }
              />
              {/* Outside the label: it is not dimmed with it. */}
              {state !== 'ready' && (
                <p id={`${noteId}-${id}`} className="-mt-2 ps-[2.875rem] pe-4 pb-2 text-body-md text-on-surface-variant sm:ps-[3.375rem]">
                  {t(`newPlan.lectures.${state}`)}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
