import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { PlanSummary } from './api';
import { PlanMenu } from './DeletePlan';
import { Facts, Progress } from './PlanFrame';
import { formatDay } from './planDates';
import { hasExamAhead, listedExams } from './planProgress';
import { usePlanText } from './planText';

/** One of the other plans. The whole row opens it: the link is stretched over it. */
export function PlanRow({ row, today, onDeleted }: { row: PlanSummary; today: string; onDeleted: () => void }) {
  const { t, i18n } = useTranslation();
  const text = usePlanText();
  const day = (date: string) => formatDay(date, i18n.language, 'full');
  const exams = listedExams(row);
  const last = exams.at(-1)?.date;
  return (
    <li
      data-plan={row.plan_id}
      data-glide={row.plan_id}
      className="group relative flex items-center gap-2 bg-surface py-4 ps-4 pe-2 transition-colors duration-(--motion-state) first:rounded-t-md last:rounded-b-md hover:bg-surface-container-low sm:ps-6 sm:pe-4"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0 basis-full sm:flex-1 sm:basis-48">
          {/* A plan has no name of its own: its courses are its name. */}
          <Link
            to={`/study-plans/${row.plan_id}`}
            data-plan-link={row.plan_id}
            className="block w-fit max-w-full text-body-lg font-medium text-on-surface transition-colors duration-(--motion-state) [overflow-wrap:anywhere] group-hover:text-primary focus-visible:outline-none after:absolute after:inset-0 focus-visible:after:rounded-md focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus"
          >
            {text.courses(exams)}
          </Link>
          <Facts
            facts={[
              last ? t('studyPlans.row.range', { from: formatDay(row.start_date, i18n.language, last.slice(0, 4) === row.start_date.slice(0, 4) ? 'short' : 'full'), to: day(last) }) : t('studyPlans.row.from', { from: day(row.start_date) }),
              !hasExamAhead(row, today) && t('studyPlans.row.over'),
            ]}
          />
        </div>
        <div className="w-full sm:w-52">
          <Progress slim progress={row.progress} />
        </div>
      </div>
      <PlanMenu planId={row.plan_id} name={text.planName(exams)} className="z-1 shrink-0" onStarted={onDeleted} />
    </li>
  );
}
