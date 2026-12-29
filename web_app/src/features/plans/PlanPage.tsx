import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { isApiError } from '../../shared/api/errors';
import { cn } from '../../shared/lib/cn';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { usePlace, type PlaceParts } from '../../shared/lib/usePlace';
import { isUuid } from '../../shared/lib/uuid';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { ProgressBar } from '../../shared/ui/ProgressBar';
import { Skeleton } from '../../shared/ui/Skeleton';
import type { Plan } from './api';
import { DayTasks, Today, type PlanView } from './DayTasks';
import { DeletingPlan, PlanMenu } from './DeletePlan';
import { planDeletes } from './planDeletes';
import { CARD_CLASS, Notice, PAGE_CLASS, Facts, Progress, Retry } from './PlanFrame';
import { addDays, daysBetween, formatDay, useToday } from './planDates';
import { daysOf, examsOf, minutesOf, partsOf, progressOf, tasksOf, type PlanDay } from './planProgress';
import { usePlanText } from './planText';
import { failedOnce, useLectureNames, usePlan, type LectureNames } from './queries';
import { useMarkTask } from './useMarkTask';

/** Later days are behind a button. */
const DAYS_SHOWN = 7;
/** From 1200 px, as the lecture page: the days, and beside them the progress and the exams. */
const COLUMNS = 'flex flex-col gap-4 sm:gap-6 wide:grid wide:grid-cols-[minmax(0,1fr)_18rem] wide:items-start';
const SIDE = 'wide:col-start-2 wide:row-start-1';
const MAIN = 'flex min-w-0 flex-col gap-4 sm:gap-6 wide:col-start-1 wide:row-start-1';

/** /study-plans/:planId: today, then the coming days, then the past ones, folded. */
export function PlanPage() {
  const { planId = '' } = useParams();
  return <PlanById key={planId} planId={planId} />;
}

function PlanById({ planId }: { planId: string }) {
  const { t } = useTranslation();
  const valid = isUuid(planId);
  const plan = usePlan(planId, valid);
  const names = useLectureNames(plan.data);
  const ready = !!plan.data && names.settled;
  const [shown, setShown] = useState(false);
  if (ready && !shown) setShown(true);
  const place = usePlace(shown);
  const visible = shown || ready;
  const enter = useContentEnter(visible);
  const navigate = useNavigate();
  const text = usePlanText();
  const deleting = useSyncExternalStore(planDeletes.subscribe, planDeletes.getSnapshot).get(planId);
  const missing = !valid || (isApiError(plan.error) && plan.error.status === 404);
  return (
    <div className={PAGE_CLASS}>
      <div className="flex min-h-9 items-center justify-between gap-4">
        <Link to="/study-plans" className={buttonClass({ variant: 'ghost', size: 'sm', className: '-ms-3' })}>
          <Icon name="arrowBack" size={18} />
          {t('studyPlans.back')}
        </Link>
        {visible && plan.data && !deleting && <PlanMenu planId={planId} name={text.planName(examsOf(plan.data))} className="-my-1 -me-2" onStarted={() => void navigate('/study-plans')} />}
      </div>
      {deleting ? (
        <DeletingPlan plan={deleting} />
      ) : missing ? (
        <Notice icon="searchOff" title={t('studyPlans.notFound.title')} body={t('studyPlans.notFound.body')} />
      ) : visible && plan.data ? (
        <PlanDays plan={plan.data} names={names.names} place={place} enter={enter} />
      ) : !plan.data && failedOnce(plan) ? (
        <Retry text={t('studyPlans.planError')} busy={plan.isFetching} onRetry={() => void plan.refetch()} />
      ) : (
        <Loading />
      )}
    </div>
  );
}

/** As high as what comes. */
function Loading() {
  const { t } = useTranslation();
  return (
    <div aria-busy="true" className={COLUMNS}>
      <span role="status" className="sr-only">
        {t('studyPlans.planLoading')}
      </span>
      <div className={cn(CARD_CLASS, SIDE, 'flex min-h-14 items-center px-4 wide:h-96 wide:items-start wide:p-6')}>
        <Skeleton className="h-5 w-full" />
      </div>
      <div className={cn(CARD_CLASS, MAIN, 'min-h-[60dvh] p-4 sm:p-6')}>
        <Skeleton className="h-7 w-32" />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-20 w-full" />
        ))}
      </div>
    </div>
  );
}

function PlanDays({ plan, names, place, enter }: { plan: Plan; names: LectureNames; place: PlaceParts; enter: string | undefined }) {
  const { t } = useTranslation();
  const today = useToday();
  const onMark = useMarkTask();
  const parts = partsOf(plan);
  const view: PlanView = { plan, names, parts, today, onMark };
  const days = daysOf(plan, today);
  return (
    <div className={cn(COLUMNS, enter)}>
      <Overview plan={plan} today={today} hasParts={parts.size > 0} open={place.isOpen('overview')} onToggle={() => place.toggle('overview')} />
      <div className={MAIN}>
        <section className={CARD_CLASS}>
          <Today view={view} day={days.today} coming={days.coming} heading="h2" title={t('studyPlans.today.title')} />
        </section>
        {days.coming.length > 0 && <Coming view={view} days={days.coming} all={place.isOpen('coming')} onAll={() => place.toggle('coming')} />}
        {days.past.length > 0 && <Past view={view} days={days.past} open={place.isOpen('past')} onToggle={() => place.toggle('past')} />}
      </div>
    </div>
  );
}

interface OverviewProps {
  plan: Plan;
  today: string;
  hasParts: boolean;
  open: boolean;
  onToggle: () => void;
}

/** The progress and the exams. Under 1200 px one line, so today's tasks are at the top of the screen; a tap opens the rest. */
function Overview({ plan, today, hasParts, open, onToggle }: OverviewProps) {
  const { t, i18n } = useTranslation();
  const text = usePlanText();
  const progress = progressOf(tasksOf(plan));
  const exams = examsOf(plan);
  const next = exams.find((exam) => exam.date >= today);
  const title = t('studyPlans.progress.title');
  return (
    // Beside the days it stays in view, unless it may be higher than the window.
    <section aria-label={title} className={cn(CARD_CLASS, SIDE, 'relative', exams.length <= 3 && 'wide:tall:sticky wide:tall:top-24')}>
      <h2 className="wide:hidden">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-h-14 w-full items-center gap-3 rounded-md px-4 pb-1 text-start text-body-md transition-colors duration-(--motion-state) hover:bg-surface-container-low sm:px-6"
        >
          <span className={open ? 'min-w-0 flex-1 font-headline text-headline-sm text-on-surface' : 'sr-only'}>{title}</span>
          {!open && (
            <>
              <span className="font-medium text-primary">{t('studyPlans.progress.percentage', { percentage: Math.floor(progress.completion_percentage) })}</span>
              <span className="flex min-w-0 flex-1 gap-1.5 text-on-surface-variant">
                {next ? (
                  <>
                    {/* A long name is cut, the days left are not. */}
                    <span className="truncate-text text-on-surface">{t('studyPlans.exams.on', { course: `\u2068${next.name}\u2069` })}</span>
                    <span className="shrink-0">{text.daysLeft(next.date, today)}</span>
                  </>
                ) : (
                  t('studyPlans.progress.over')
                )}
              </span>
            </>
          )}
          <Icon name="expandMore" size={24} className={cn('text-on-surface-variant transition-transform duration-(--motion-state)', open && 'rotate-180')} />
        </button>
      </h2>
      <div aria-hidden="true" className={cn('absolute inset-x-4 top-12 transition-opacity duration-(--motion-state) sm:inset-x-6 wide:hidden', open && 'opacity-0')}>
        <ProgressBar label="" value={progress.completion_percentage} className="h-1!" />
      </div>
      {/* A browser that cannot animate to "auto" (interpolate-size) opens it at once. */}
      <div
        className={cn(
          'overflow-hidden transition-[height,visibility] duration-(--motion-enter) ease-state [interpolate-size:allow-keywords] wide:visible wide:h-auto',
          open ? 'h-auto' : 'invisible h-0',
        )}
      >
        <div className="flex flex-col gap-4 px-4 pt-1 pb-4 sm:px-6 sm:pb-6 wide:pt-6">
          <div className="flex flex-col gap-2">
            <h2 className="hidden font-headline text-headline-sm text-on-surface wide:block">{title}</h2>
            <Progress progress={progress} />
            {hasParts && <p className="text-body-sm text-on-surface-variant">{t('studyPlans.progress.parts')}</p>}
          </div>
          <div className="border-t border-outline-variant pt-4">
            <h3 className="font-headline text-title-md text-on-surface">{t('studyPlans.exams.title')}</h3>
            <ul className="-mb-3 divide-y divide-outline-variant">
              {exams.map((exam) => (
                <li key={exam.courseId} data-course={exam.courseId} className="flex flex-col gap-1 py-3">
                  <span className="text-body-lg text-on-surface [overflow-wrap:anywhere]">
                    <bdi>{exam.name}</bdi>
                  </span>
                  <Progress slim progress={exam.progress} />
                  <Facts
                    facts={[
                      formatDay(exam.date, i18n.language, 'weekday'),
                      <span className={exam.date < today ? undefined : 'font-medium text-on-surface'}>{text.daysLeft(exam.date, today)}</span>,
                    ]}
                  />
                </li>
              ))}
            </ul>
            {!next && <p className="mt-3 border-t border-outline-variant pt-3 text-body-md text-on-surface-variant">{t('studyPlans.progress.over')}</p>}
          </div>
        </div>
      </div>
    </section>
  );
}

function Coming({ view, days, all, onAll }: { view: PlanView; days: PlanDay[]; all: boolean; onAll: () => void }) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="coming-days" className="flex flex-col gap-3">
      <h2 id="coming-days" className="font-headline text-headline-sm text-on-surface">
        {t('studyPlans.coming.title')}
      </h2>
      {days.slice(0, all ? undefined : DAYS_SHOWN).map((day, i) => (
        <Day key={day.date} view={view} day={day} after={days[i - 1]?.date ?? view.today} />
      ))}
      {!all && days.length > DAYS_SHOWN && (
        <Button variant="ghost" className="min-h-11 self-center" onClick={onAll}>
          {t('studyPlans.all', { total: days.length })}
        </Button>
      )}
    </section>
  );
}

/** One day. `after`: the day shown before it; what is between them has no tasks, and that is said. */
function Day({ view, day, after }: { view: PlanView; day: PlanDay; after?: string }) {
  const { t, i18n } = useTranslation();
  const text = usePlanText();
  const written = (date: string) => formatDay(date, i18n.language, 'weekday');
  const free = after ? daysBetween(after, day.date) - 1 : 0;
  const tomorrow = addDays(view.today, 1);
  const [from, to] = [after && addDays(after, 1), addDays(day.date, -1)];
  return (
    <>
      {free > 0 && from && (
        <p className="px-4 text-body-md text-on-surface-variant sm:px-6">
          {free > 1 ? t('studyPlans.coming.gap', { from: written(from), to: written(to) }) : from === tomorrow ? t('studyPlans.coming.gapTomorrow') : t('studyPlans.coming.gapDay', { date: written(from) })}
        </p>
      )}
      <section data-day={day.date} className={CARD_CLASS}>
        <div className="flex flex-col justify-between gap-x-4 border-b border-outline-variant px-4 py-3 sm:flex-row sm:items-baseline sm:px-6">
          <h3 className="font-headline text-title-md text-on-surface">{day.date === tomorrow ? t('studyPlans.coming.tomorrow', { date: written(day.date) }) : written(day.date)}</h3>
          <p className="text-body-md text-on-surface-variant">{day.tasks.length ? text.duration(minutesOf(day.tasks)) : t('studyPlans.coming.examOnly')}</p>
        </div>
        <DayTasks view={view} day={day} />
      </section>
    </>
  );
}

function Past({ view, days, open, onToggle }: { view: PlanView; days: PlanDay[]; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  const left = days.flatMap((day) => day.tasks).filter((task) => task.completion_status !== 'completed').length;
  return (
    <section className="flex flex-col gap-3">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className={cn(CARD_CLASS, 'flex min-h-11 w-full items-center gap-4 px-4 py-3 text-start transition-colors duration-(--motion-state) hover:bg-surface-container-low sm:px-6')}
        >
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4">
            <span className="font-headline text-headline-sm text-on-surface">{t('studyPlans.past.title')}</span>
            <span className="text-body-md text-on-surface-variant">{t('studyPlans.past.left', { count: left })}</span>
          </span>
          <Icon name="expandMore" size={24} className={cn('text-on-surface-variant transition-transform duration-(--motion-state)', open && 'rotate-180')} />
        </button>
      </h2>
      {open && (
        <div className="content-enter flex flex-col gap-3">
          {days.map((day) => (
            <Day key={day.date} view={view} day={day} />
          ))}
        </div>
      )}
    </section>
  );
}
