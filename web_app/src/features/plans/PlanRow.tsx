import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { cn } from '../../shared/lib/cn';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { Skeleton } from '../../shared/ui/Skeleton';
import type { Plan, PlanSummary } from './api';
import { Facts, Progress } from './PlanFrame';
import { formatDay } from './planDates';
import { examsOf, hasExamAhead, progressOf, tasksOf, type Exam } from './planProgress';

/** A plan has no name of its own: its courses are its name. */
export function CourseNames({ exams }: { exams: Exam[] }) {
  const { t } = useTranslation();
  return exams.map((exam, i) => (
    <Fragment key={exam.courseId}>
      {i > 0 && t('studyPlans.comma')}
      <bdi>{exam.name}</bdi>
    </Fragment>
  ));
}

interface PlanRowProps {
  row: PlanSummary;
  /** Comes after the row. */
  plan?: Plan;
  failed: boolean;
  loading: boolean;
  today: string;
  onRetry: () => void;
}

/** One of the other plans. The whole row opens it: the link is stretched over it. */
export function PlanRow({ row, plan, failed, loading, today, onRetry }: PlanRowProps) {
  const { t, i18n } = useTranslation();
  const day = (date: string) => formatDay(date, i18n.language, 'full');
  if (!plan && failed) {
    return (
      <li data-plan={row.plan_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4 sm:px-6">
        <div className="min-w-0 flex-1 basis-48">
          <p className="flex items-start gap-1.5 text-body-lg text-error">
            <Icon name="error" size={18} className="mt-1.25" />
            {t('studyPlans.row.loadError')}
          </p>
          <p className="text-body-md text-on-surface-variant">{t('studyPlans.row.from', { from: day(row.start_date) })}</p>
        </div>
        <Button variant="secondary" size="sm" icon="refresh" className="min-h-11" loading={loading} aria-label={t('studyPlans.row.retryLabel', { date: day(row.start_date) })} onClick={onRetry}>
          {t('common.retry')}
        </Button>
      </li>
    );
  }
  const exams = plan && examsOf(plan);
  const last = exams?.at(-1)?.date;
  return (
    <li
      data-plan={row.plan_id}
      aria-busy={!plan || undefined}
      className={cn('group relative flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4 transition-colors duration-(--motion-state) first:rounded-t-md last:rounded-b-md sm:px-6', plan && 'hover:bg-surface-container-low')}
    >
      <div className="min-w-0 basis-full sm:flex-1 sm:basis-48">
        {exams ? (
          <Link
            to={`/study-plans/${row.plan_id}`}
            className="block w-fit max-w-full text-body-lg font-medium text-on-surface transition-colors duration-(--motion-state) [overflow-wrap:anywhere] group-hover:text-primary focus-visible:outline-none after:absolute after:inset-0 focus-visible:after:rounded-md focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus"
          >
            <CourseNames exams={exams} />
          </Link>
        ) : (
          <Skeleton className="my-1 h-5 w-48 max-w-full" />
        )}
        <Facts
          facts={[
            last ? t('studyPlans.row.range', { from: formatDay(row.start_date, i18n.language, last.slice(0, 4) === row.start_date.slice(0, 4) ? 'short' : 'full'), to: day(last) }) : t('studyPlans.row.from', { from: day(row.start_date) }),
            plan && !hasExamAhead(plan, today) && t('studyPlans.row.over'),
          ]}
        />
      </div>
      <div className="w-full sm:w-52">
        <Progress slim progress={plan ? progressOf(tasksOf(plan)) : row.progress} />
      </div>
    </li>
  );
}
