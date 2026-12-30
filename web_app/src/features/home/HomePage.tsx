import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { afterInAppNavigation, useContentEnter, whenSettled } from '../../shared/lib/usePageEnter';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useToast } from '../../shared/ui/Toast';
import { hiddenIds, watchDeletes } from '../../shared/undo/deleteQueue';
import { useCurrentUser } from '../auth/guards';
import { useCourses } from '../courses/queries';
import { isGone, type PlanSummary } from '../plans/api';
import { Today } from '../plans/DayTasks';
import { formatDay, useToday } from '../plans/planDates';
import { CARD_CLASS, Retry, TodaySkeleton } from '../plans/PlanFrame';
import { daysOf, hasExamAhead, partsOf } from '../plans/planProgress';
import { failedOnce, useLectureNames, usePlan, usePlans } from '../plans/queries';
import { useMarkTask } from '../plans/useMarkTask';
import { useProgress } from '../progress/queries';
import { useInProgressRows, useMyQuizzes } from '../quizzes/queries';
import { QuizLine } from '../quizzes/QuizLine';
import { rowOf, rowOfAttempt, sectionsOf, withoutRepeats } from '../quizzes/quizLists';

const QUIZZES = 3;
const COURSES = 4;
const INSET = 'px-4 sm:px-6';
const COLUMN = 'flex min-w-0 flex-col gap-4 sm:gap-6';

/** /: what to do today. Each part loads on its own, and only the one that fails says so. The h1 is in the shell header. */
export function HomePage() {
  const { t, i18n } = useTranslation();
  const { user } = useCurrentUser();
  const today = useToday();
  // What is waiting for its delete is not shown here either.
  const hiddenNow = useSyncExternalStore(watchDeletes, hiddenIds);
  const hidden = new Set(hiddenNow.split(','));
  const courses = useCourses();
  // The first load: what is further down is asked for after the tasks and courses, or after a second without them.
  const client = useQueryClient();
  const [ready, setReady] = useState(afterInAppNavigation);
  useEffect(() => (ready ? undefined : whenSettled(() => client.isFetching() > 0, () => setReady(true), 1000)), [client, ready]);
  // Certain only when the server says so, never after an error.
  const newStudent = courses.data?.length === 0;
  // "Nothing here" waits for this: a new student gets one card, and not first a page of empty ones.
  const known = !!courses.data || failedOnce(courses);

  return (
    <div className="mx-auto flex w-full max-w-[70rem] flex-col gap-4 sm:gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="font-headline text-headline-md text-on-surface [overflow-wrap:anywhere]">{t('home.welcome', { username: user.username })}</h2>
        <p className="text-body-lg text-on-surface-variant">{formatDay(today, i18n.language, 'weekday')}</p>
      </div>
      {newStudent ? (
        <FirstCourse />
      ) : (
        <>
          <Link
            to="/assistant"
            className={cn(CARD_CLASS, 'flex min-h-14 items-center gap-3 border-outline px-4 text-body-lg text-on-surface-variant transition-colors duration-(--motion-state) hover:border-primary hover:text-on-surface sm:px-6')}
          >
            <Icon name="forum" className="text-primary" />
            <span className="min-w-0 flex-1">{t('home.ask')}</span>
            <Icon name="arrowForward" size={20} />
          </Link>
          <div className="flex flex-col gap-4 sm:gap-6 wide:grid wide:grid-cols-[minmax(0,1fr)_20rem] wide:items-start">
            <div className={COLUMN}>
              <Tasks today={today} hidden={hidden} known={known} />
              <Quizzes hidden={hidden} known={known} ready={ready} />
            </div>
            <div className={COLUMN}>
              <Courses courses={courses} hidden={hidden} />
              <Progress ready={ready} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** A part of the page: its title, the way to the whole of it, and what it has. */
function Part({ id, title, all, children }: { id: string; title: string; all?: { to: string; text: string }; children: ReactNode }) {
  return (
    <section aria-labelledby={`home-${id}`} data-home={id} className={CARD_CLASS}>
      <div className={cn('flex min-h-14 items-center justify-between gap-4', INSET)}>
        <h2 id={`home-${id}`} className="font-headline text-headline-sm text-on-surface">
          {title}
        </h2>
        {all && (
          <Link to={all.to} className={buttonClass({ variant: 'ghost', size: 'sm', className: '-me-3 min-h-11 shrink-0' })}>
            {all.text}
          </Link>
        )}
      </div>
      <div className="border-t border-outline-variant">{children}</div>
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <div className={cn('flex flex-col items-start gap-3 py-5 text-body-lg text-on-surface-variant', INSET)}>{children}</div>;

/** As high as `count` rows. */
function Rows({ count, className }: { count: number; className: string }) {
  const { t } = useTranslation();
  return (
    <div aria-busy="true" className="divide-y divide-outline-variant">
      <span role="status" className="sr-only">
        {t('home.loading')}
      </span>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={cn('flex flex-col justify-center gap-2.5', INSET, className)}>
          <Skeleton className="h-5 w-1/2" />
          <Skeleton className="h-4 w-1/3" />
        </div>
      ))}
    </div>
  );
}

interface PartProps {
  hidden: ReadonlySet<string>;
  /** It is known if the student has courses. */
  known: boolean;
}

/** Today's tasks of the plan that has started and still has an exam ahead; of several, the newest. */
function Tasks({ today, hidden, known }: PartProps & { today: string }) {
  const { t, i18n } = useTranslation();
  const plans = usePlans();
  const ahead = plans.data?.filter((plan) => !hidden.has(plan.plan_id) && hasExamAhead(plan, today)) ?? [];
  const current = ahead.find((plan) => plan.start_date <= today);
  const detail = usePlan(current?.plan_id ?? '', !!current);
  const names = useLectureNames(detail.data);
  const onMark = useMarkTask();
  const plan = detail.data;
  const visible = !!plan && names.settled;
  const enter = useContentEnter(visible);

  if (visible) {
    const days = daysOf(plan, today);
    return (
      <section data-home="tasks" className={cn(CARD_CLASS, enter)}>
        <Today view={{ plan, names: names.names, parts: partsOf(plan), today, onMark, late: [], onReplan: undefined }} day={days.today} coming={days.coming} heading="h2" title={t('home.tasks')} />
      </section>
    );
  }
  const failed = !plans.data ? failedOnce(plans) && plans : !plan && failedOnce(detail) && detail;
  if (failed) {
    // A plan that was deleted on another device: the list knows.
    return <Retry text={t('home.tasksError')} busy={failed.isFetching} onRetry={() => void (isGone(detail.error) ? plans.refetch() : failed.refetch())} />;
  }
  if (plans.data && !current && known) {
    const next = ahead.reduce<PlanSummary | undefined>((first, other) => (!first || other.start_date < first.start_date ? other : first), undefined);
    return (
      <Part id="tasks" title={t('home.tasks')}>
        <Empty>
          <p>{next ? t('home.planStarts', { date: formatDay(next.start_date, i18n.language, 'weekday') }) : t('home.noPlan')}</p>
          <Link to={next ? `/study-plans/${next.plan_id}` : '/study-plans/new'} className={buttonClass({ variant: 'tonal', className: 'min-h-11' })}>
            {t(next ? 'home.openPlan' : 'home.makePlan')}
          </Link>
        </Empty>
      </Part>
    );
  }
  return (
    <section data-home="tasks" className={cn(CARD_CLASS, 'p-4 sm:p-6')}>
      <TodaySkeleton />
    </section>
  );
}

/** What waits: first the quizzes to go on with, then the new ones. */
function Quizzes({ hidden, known, ready }: PartProps & { ready: boolean }) {
  const { t } = useTranslation();
  const quizzes = useMyQuizzes(ready);
  const begun = useInProgressRows(ready);
  // Both, or a row would push the others down when the second one comes.
  const settled = !!quizzes.data && (!!begun.data || failedOnce(begun));
  const listed = quizzes.data?.pages.flatMap((page) => page.quizzes.map(rowOf)) ?? [];
  // Begun long ago, and further down the list than what was asked for.
  const older = (begun.data ?? []).filter((attempt) => attempt.answered_questions && !listed.some((row) => row.quizId === attempt.quiz_id)).map(rowOfAttempt);
  const sections = sectionsOf(withoutRepeats([...listed, ...older]).filter((row) => !hidden.has(row.quizId)));
  const rows = [...sections.now.filter((row) => row.state.kind === 'open'), ...sections.new].slice(0, QUIZZES);
  const enter = useContentEnter(settled);

  if (!quizzes.data && failedOnce(quizzes)) return <Retry text={t('home.quizzesError')} busy={quizzes.isFetching} onRetry={() => void quizzes.refetch()} />;
  return (
    <Part id="quizzes" title={t('nav.quizzes')} all={{ to: '/quizzes', text: t('home.allQuizzes') }}>
      {settled && rows.length > 0 ? (
        <ul className={cn('divide-y divide-outline-variant', enter)}>
          {rows.map((row) => (
            <QuizLine key={row.quizId} row={row} name={row.title} inset={INSET} last />
          ))}
        </ul>
      ) : settled && known ? (
        <Empty>
          <p>{t('home.noQuizzes')}</p>
        </Empty>
      ) : (
        <Rows count={QUIZZES} className="h-[5.75rem]" />
      )}
    </Part>
  );
}

function Courses({ courses, hidden }: { courses: ReturnType<typeof useCourses>; hidden: ReadonlySet<string> }) {
  const { t } = useTranslation();
  const enter = useContentEnter(!!courses.data);
  if (!courses.data && failedOnce(courses)) return <Retry text={t('home.coursesError')} busy={courses.isFetching} onRetry={() => void courses.refetch()} />;
  return (
    <Part id="courses" title={t('nav.courses')} all={{ to: '/courses', text: t('home.allCourses') }}>
      {courses.data ? (
        <ul className={cn('divide-y divide-outline-variant', enter)}>
          {courses.data
            .filter((course) => !hidden.has(course.course_id))
            .slice(0, COURSES)
            .map((course) => (
              <li key={course.course_id} className="group last:[&>a]:rounded-b-md">
                <Link to={`/courses/${course.course_id}`} className={cn('flex min-h-18 flex-col justify-center py-3 -outline-offset-2 transition-colors duration-(--motion-state) hover:bg-surface-container-low active:bg-surface-container', INSET)}>
                  <bdi dir={dirOf(course.course_name)} className="line-clamp-2 text-align-match-parent text-body-lg font-medium text-on-surface transition-colors duration-(--motion-state) [overflow-wrap:anywhere] group-hover:text-primary">
                    {course.course_name}
                  </bdi>
                  <span className="text-body-sm text-on-surface-variant">{t('courses.lectureCount', { count: course.lecture_count })}</span>
                </Link>
              </li>
            ))}
        </ul>
      ) : (
        <Rows count={COURSES} className="h-18" />
      )}
    </Part>
  );
}

/** One line, and nothing before the first result: it is the last on the page, so nothing moves when it comes. */
function Progress({ ready }: { ready: boolean }) {
  const { t } = useTranslation();
  const progress = useProgress(ready);
  if (!progress.data) return failedOnce(progress) && <Retry text={t('home.progressError')} busy={progress.isFetching} onRetry={() => void progress.refetch()} />;
  const { average_score: average, unique_quizzes_completed: taken } = progress.data.overview;
  if (!taken) return null;
  return (
    <Link to="/progress" data-home="progress" className={cn(CARD_CLASS, 'content-enter flex min-h-14 items-center gap-3 py-3 text-body-lg text-on-surface transition-colors duration-(--motion-state) hover:border-primary', INSET)}>
      <Icon name="monitoring" className="text-primary" />
      <span className="min-w-0 flex-1">
        {t('home.average', { percentage: Math.round(average) })} {t('home.taken', { count: taken })}
      </span>
      <Icon name="arrowForward" size={20} className="text-on-surface-variant" />
    </Link>
  );
}

/** A new student: one thing to do. The form's code comes when it is asked for. */
function FirstCourse() {
  const { t } = useTranslation();
  const toast = useToast();
  const [opening, setOpening] = useState(false);
  const [form, setForm] = useState<{ Dialog: (typeof import('../courses/coursesChunk'))['CourseFormDialog'] } | null>(null);
  const open = async () => {
    setOpening(true);
    try {
      setForm({ Dialog: (await import('../courses/coursesChunk')).CourseFormDialog });
    } catch {
      toast.show({ tone: 'error', message: t('home.first.openFailed') });
    }
    setOpening(false);
  };
  return (
    <section data-home="first" className={cn(CARD_CLASS, 'content-enter flex flex-col items-center gap-4 p-8 text-center sm:p-12')}>
      <span className="flex size-14 items-center justify-center rounded-full bg-primary-container text-on-primary-container">
        <Icon name="libraryBooks" size={28} />
      </span>
      <p className="max-w-md text-balance text-body-lg text-on-surface-variant">{t('home.first.body')}</p>
      <Button icon="add" className="min-h-11" loading={opening} onClick={() => void open()}>
        {t('home.first.title')}
      </Button>
      {form && (
        <form.Dialog
          onClose={() => setForm(null)}
          onSaved={(name) => {
            // This card goes as soon as the course is there: the focus goes on from the title of the page.
            requestAnimationFrame(() => document.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true }));
            setForm(null);
            toast.show({ tone: 'success', message: t('courses.form.created', { name }) });
          }}
        />
      )}
    </section>
  );
}
