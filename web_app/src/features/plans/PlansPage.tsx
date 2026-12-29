import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { isApiError } from '../../shared/api/errors';
import { cn } from '../../shared/lib/cn';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { usePlace } from '../../shared/lib/usePlace';
import { buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { useCurrentUser } from '../auth/guards';
import type { Plan, PlanSummary } from './api';
import { Today } from './DayTasks';
import { PlanMenu } from './DeletePlan';
import { holdsBack, useMaking, waitingPath } from './making';
import { planDeletes } from './planDeletes';
import { CARD_CLASS, Facts, Notice, PAGE_CLASS, PlanSkeleton, Progress, Retry, TodaySkeleton } from './PlanFrame';
import { PlanRow } from './PlanRow';
import { formatDay, useToday } from './planDates';
import { currentPlan, daysOf, listedExams, partsOf } from './planProgress';
import { usePlanText } from './planText';
import { LateTasks, useReplan } from './ReplanDialog';
import { failedOnce, useLectureNames, usePlan, usePlans } from './queries';
import { useMarkTask } from './useMarkTask';

/** /study-plans: the current plan with today's tasks, then the other plans. The h1 is in the shell header. */
export function PlansPage() {
  const { t } = useTranslation();
  const today = useToday();
  const plans = usePlans();
  const hidden = useSyncExternalStore(planDeletes.subscribe, planDeletes.getSnapshot);
  const list = plans.data?.filter((plan) => !hidden.has(plan.plan_id)) ?? [];
  const [keptId, keep] = useState<string>();
  const current = currentPlan(list, today, keptId);
  if (current && current.plan_id !== keptId) keep(current.plan_id);

  // The list has everything for a row; the days are only loaded for the current plan.
  const detail = usePlan(current?.plan_id ?? '', !!current);
  const names = useLectureNames(detail.data);
  const allThere = !!plans.data && (!current || (detail.data ? names.settled : failedOnce(detail)));
  // And stays: a part that is loaded later does not take the others away.
  const [shown, setShown] = useState(false);
  if (allThere && !shown) setShown(true);
  const visible = shown || allThere;
  usePlace(visible);
  const enter = useContentEnter(visible);
  const page = useRef<HTMLDivElement>(null);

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
  const rows = list.filter((plan) => plan !== current);
  /** The pressed button goes with its plan: the focus moves to the next plan, or to the page. */
  const focusNextTo = (planId: string) => {
    const links = [...page.current!.querySelectorAll<HTMLElement>('[data-plan-link]')];
    const at = links.findIndex((link) => link.dataset.planLink === planId);
    const next = links[at + 1] ?? links[at - 1];
    requestAnimationFrame(() => (next?.isConnected ? next : document.querySelector<HTMLElement>('h1'))?.focus({ preventScroll: true }));
  };
  return (
    <div ref={page} className={cn(PAGE_CLASS, enter)}>
      <NewPlan first={!list.length} />
      {current ? (
        <CurrentPlan
          key={current.plan_id}
          row={current}
          plan={detail.data}
          names={names.names}
          today={today}
          onDeleted={() => focusNextTo(current.plan_id)}
          retry={
            !detail.data &&
            failedOnce(detail) && (
              <Retry
                text={t('studyPlans.planError')}
                busy={detail.isFetching}
                // Deleted on another device: the list knows.
                onRetry={() => void (isApiError(detail.error) && detail.error.status === 404 ? plans.refetch() : detail.refetch())}
              />
            )
          }
        />
      ) : (
        list.length > 0 && (
          <section data-glide="" className={cn(CARD_CLASS, 'p-4 sm:p-6')}>
            <h2 className="font-headline text-headline-sm text-on-surface">{t('studyPlans.noCurrent')}</h2>
            <p className="text-body-lg text-on-surface-variant">{t('studyPlans.noCurrentBody')}</p>
          </section>
        )
      )}
      {rows.length > 0 && (
        <section aria-labelledby="other-plans" data-glide="" className="flex flex-col gap-3">
          <h2 id="other-plans" className="font-headline text-headline-sm text-on-surface">
            {t(current ? 'studyPlans.others' : 'studyPlans.yours')}
          </h2>
          <ul className={cn(CARD_CLASS, 'divide-y divide-outline-variant')}>
            {rows.map((row) => (
              <PlanRow key={row.plan_id} row={row} today={today} onDeleted={() => focusNextTo(row.plan_id)} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** "New plan"; or, while one is being made, where that is. `first`: there are no plans yet. */
function NewPlan({ first }: { first: boolean }) {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const making = useMaking(user.user_id);
  const waiting = holdsBack(making);
  const button = (
    <Link to="/study-plans/new" className={buttonClass({ className: 'min-h-11' })}>
      <Icon name="add" size={18} />
      {t(first ? 'studyPlans.empty.first' : 'studyPlans.new')}
    </Link>
  );
  return (
    <>
      {making && (
        <Link
          to={waitingPath(making)}
          className={cn(CARD_CLASS, 'group flex min-h-16 items-center gap-4 px-4 py-3 transition-colors duration-(--motion-state) hover:bg-surface-container-low sm:px-6')}
        >
          <span className="min-w-0 flex-1 text-body-lg font-medium text-on-surface">
            {t(making.over ? 'studyPlans.making.over' : 'studyPlans.making.title')}
            {!making.over && (
              <span aria-hidden="true" className="waiting-dots ms-2 inline-flex gap-1">
                <i />
                <i />
                <i />
              </span>
            )}
          </span>
          <span className="shrink-0 text-label-lg text-primary">{t(making.over ? 'studyPlans.making.why' : 'studyPlans.making.show')}</span>
        </Link>
      )}
      {!waiting && first && (
        <Notice icon="calendarToday" title={t('studyPlans.empty.title')} body={t('studyPlans.empty.body')}>
          {button}
        </Notice>
      )}
      {!waiting && !first && <div className="-mb-1 flex justify-end">{button}</div>}
    </>
  );
}

interface CurrentPlanProps {
  row: PlanSummary;
  /** Comes after the row; or could not be loaded (`retry`). */
  plan: Plan | undefined;
  retry: ReactNode;
  names: ReturnType<typeof useLectureNames>['names'];
  today: string;
  onDeleted: () => void;
}

function CurrentPlan({ row, plan, retry, names, today, onDeleted }: CurrentPlanProps) {
  const { t, i18n } = useTranslation();
  const text = usePlanText();
  const onMark = useMarkTask();
  const exams = listedExams(row);
  const next = exams.find((exam) => exam.date >= today);
  const days = plan && daysOf(plan, today);
  const tasks = useRef<HTMLDivElement>(null);
  const { found, ask, dialog } = useReplan(plan, today, tasks);
  return (
    <section aria-labelledby="current-plan" data-plan={row.plan_id} data-glide={row.plan_id} className={CARD_CLASS}>
      <div className="flex flex-col gap-4 p-4 sm:p-6">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <h2 id="current-plan" className="min-w-0 flex-1 font-headline text-headline-sm text-on-surface sm:text-headline-md">
              {t('studyPlans.current')}
            </h2>
            <Link to={`/study-plans/${row.plan_id}`} data-plan-link={row.plan_id} className={buttonClass({ variant: 'tonal', size: 'sm', className: 'min-h-11 shrink-0' })}>
              {t('studyPlans.open')}
            </Link>
            <PlanMenu planId={row.plan_id} name={text.planName(exams)} className="-me-2 shrink-0" onReplan={ask} onStarted={onDeleted} />
          </div>
          <p className="text-body-lg text-on-surface-variant [overflow-wrap:anywhere]">{text.courses(exams)}</p>
        </div>
        <Progress progress={row.progress} />
        {next && (
          <div className="flex items-start gap-2 text-body-md text-on-surface-variant">
            <Icon name="calendarToday" size={18} className="mt-0.5" />
            {/* Two lines, always: in one, the late font could move the end of it to a line of its own. */}
            <p className="min-w-0 [overflow-wrap:anywhere]">
              {t('studyPlans.exams.next')}: <span className="font-medium text-on-surface">{text.courses([next])}</span>
              <Facts facts={[formatDay(next.date, i18n.language, 'weekday'), text.daysLeft(next.date, today)]} />
            </p>
          </div>
        )}
      </div>
      <div ref={tasks} className="border-t border-outline-variant">
        {plan && found && <LateTasks key={plan.replan_history?.length} plan={plan} today={today} late={found.late} area={tasks} onReplan={() => ask?.()} className="border-b border-outline-variant bg-surface-container-low px-4 py-2 sm:px-6" />}
        {plan && days ? (
          <Today view={{ plan, names, parts: partsOf(plan), today, onMark, late: found?.late ?? [], onReplan: ask }} day={days.today} coming={days.coming} heading="h3" title={t('studyPlans.today.tasks')} />
        ) : (
          <div className="p-4 sm:p-6">{retry || <TodaySkeleton />}</div>
        )}
      </div>
      {dialog}
    </section>
  );
}
