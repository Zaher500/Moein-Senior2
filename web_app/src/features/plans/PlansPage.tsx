import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { cn } from '../../shared/lib/cn';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { usePlace } from '../../shared/lib/usePlace';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import type { Plan } from './api';
import { Today } from './DayTasks';
import { CARD_CLASS, Facts, Notice, PAGE_CLASS, PlanSkeleton, Progress, Retry } from './PlanFrame';
import { CourseNames, PlanRow } from './PlanRow';
import { formatDay, useToday } from './planDates';
import { allDone, currentPlan, daysOf, examsOf, partsOf, progressOf, tasksOf } from './planProgress';
import { usePlanText } from './planText';
import { failedOnce, useLectureNames, usePlanDetails, usePlans, type LectureNames } from './queries';
import { useMarkTask } from './useMarkTask';

/** The details of the others are loaded when they are asked for. */
const SHOWN = 5;

/** /study-plans: the current plan with today's tasks, then the other plans. The h1 is in the shell header. */
export function PlansPage() {
  const { t } = useTranslation();
  const today = useToday();
  const plans = usePlans();
  const [keptId, keep] = useState<string>();
  // And stays: a part that is loaded later does not take the others away.
  const [shown, setShown] = useState(false);
  const place = usePlace(shown);
  const all = place.isOpen('all');

  const list = plans.data ?? [];
  const first = usePlanDetails(list.slice(0, SHOWN).map((plan) => plan.plan_id));
  const loaded = (details: typeof first) => details.flatMap((detail) => detail.data ?? []);
  const waitingFor = first.findIndex((detail) => !detail.data && !failedOnce(detail));
  const firstSettled = waitingFor < 0;
  // The newest first: once the plans before it are here, a current plan is certain, and its lecture names need not wait for the rest.
  const early = currentPlan(loaded(firstSettled ? first : first.slice(0, waitingFor)), today, keptId);
  // None of the first is the current one: an older plan may be.
  const searchMore = firstSettled && !early;
  const others = list.slice(SHOWN);
  const wanted = others.filter((plan) => all || (searchMore && !allDone(plan.progress)) || plan.plan_id === keptId);
  const more = usePlanDetails(wanted.map((plan) => plan.plan_id));
  const settled = firstSettled && (!searchMore || more.every((detail) => detail.data || failedOnce(detail)));

  const current = early ?? (settled ? currentPlan(loaded(more), today, keptId) : undefined);
  if (current && current.plan_id !== keptId) keep(current.plan_id);
  const names = useLectureNames(current);

  const allThere = !!plans.data && settled && names.settled;
  if (allThere && !shown) setShown(true);
  const visible = shown || allThere;
  const enter = useContentEnter(visible);

  if (!plans.data && failedOnce(plans)) {
    return (
      <div className={PAGE_CLASS}>
        <Retry text={t('studyPlans.loadError')} busy={plans.isFetching} onRetry={() => void plans.refetch()} />
      </div>
    );
  }
  if (!visible) {
    return (
      <div className={PAGE_CLASS}>
        <PlanSkeleton label={t('studyPlans.loading')} />
      </div>
    );
  }
  if (!list.length) {
    return (
      <div className={PAGE_CLASS}>
        <Notice icon="calendarToday" title={t('studyPlans.empty.title')} body={t('studyPlans.empty.body')} />
      </div>
    );
  }
  const detailOf = (planId: string) => [...first, ...more][[...list.slice(0, SHOWN), ...wanted].findIndex((plan) => plan.plan_id === planId)];
  const rows = (all ? list : list.slice(0, SHOWN)).filter((plan) => plan.plan_id !== current?.plan_id);
  return (
    <div className={cn(PAGE_CLASS, enter)}>
      {current ? (
        <CurrentPlan key={current.plan_id} plan={current} names={names.names} today={today} />
      ) : (
        <section className={cn(CARD_CLASS, 'p-4 sm:p-6')}>
          <h2 className="font-headline text-headline-sm text-on-surface">{t('studyPlans.noCurrent')}</h2>
          <p className="text-body-lg text-on-surface-variant">{t('studyPlans.noCurrentBody')}</p>
        </section>
      )}
      {rows.length > 0 && (
        <section aria-labelledby="other-plans" className="flex flex-col gap-3">
          <h2 id="other-plans" className="font-headline text-headline-sm text-on-surface">
            {t(current ? 'studyPlans.others' : 'studyPlans.yours')}
          </h2>
          <ul className={cn(CARD_CLASS, 'divide-y divide-outline-variant')}>
            {rows.map((row) => {
              const detail = detailOf(row.plan_id);
              return <PlanRow key={row.plan_id} row={row} plan={detail?.data} failed={!!detail && failedOnce(detail)} loading={!!detail?.isFetching} today={today} onRetry={() => void detail?.refetch()} />;
            })}
          </ul>
          {!all && others.length > 0 && (
            <Button variant="ghost" className="min-h-11 self-center" onClick={() => place.toggle('all')}>
              {t('studyPlans.all', { total: list.length })}
            </Button>
          )}
        </section>
      )}
    </div>
  );
}

function CurrentPlan({ plan, names, today }: { plan: Plan; names: LectureNames; today: string }) {
  const { t, i18n } = useTranslation();
  const text = usePlanText();
  const onMark = useMarkTask();
  const days = daysOf(plan, today);
  const exams = examsOf(plan);
  const next = exams.find((exam) => exam.date >= today);
  return (
    <section aria-labelledby="current-plan" className={CARD_CLASS}>
      <div className="flex flex-col gap-4 p-4 sm:p-6">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2 id="current-plan" className="font-headline text-headline-sm text-on-surface sm:text-headline-md">
              {t('studyPlans.current')}
            </h2>
            <Link to={`/study-plans/${plan.plan_id}`} className={buttonClass({ variant: 'tonal', size: 'sm', className: 'min-h-11' })}>
              {t('studyPlans.open')}
            </Link>
          </div>
          <p className="text-body-lg text-on-surface-variant [overflow-wrap:anywhere]">
            <CourseNames exams={exams} />
          </p>
        </div>
        <Progress progress={progressOf(tasksOf(plan))} />
        {next && (
          <div className="flex items-start gap-2 text-body-md text-on-surface-variant">
            <Icon name="calendarToday" size={18} className="mt-0.5" />
            {/* Two lines, always: in one, the late font could move the end of it to a line of its own. */}
            <p className="min-w-0 [overflow-wrap:anywhere]">
              {t('studyPlans.exams.next')}: <bdi className="font-medium text-on-surface">{next.name}</bdi>
              <Facts facts={[formatDay(next.date, i18n.language, 'weekday'), text.daysLeft(next.date, today)]} />
            </p>
          </div>
        )}
      </div>
      <div className="border-t border-outline-variant">
        <Today view={{ plan, names, parts: partsOf(plan), today, onMark }} day={days.today} coming={days.coming} heading="h3" title={t('studyPlans.today.tasks')} />
      </div>
    </section>
  );
}
