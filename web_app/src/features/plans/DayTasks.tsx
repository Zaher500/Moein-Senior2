import { useTranslation } from 'react-i18next';
import { Icon } from '../../shared/ui/Icon';
import type { Plan, PlanTask } from './api';
import { Facts } from './PlanFrame';
import { addDays, formatDay } from './planDates';
import { minutesOf, type Exam, type Part, type PlanDay } from './planProgress';
import { usePlanText } from './planText';
import type { LectureNames } from './queries';
import { TaskRow } from './TaskRow';
import type { MarkTask } from './useMarkTask';

export interface PlanView {
  plan: Plan;
  names: LectureNames;
  parts: ReadonlyMap<string, Part>;
  today: string;
  onMark: MarkTask;
  /** What is left from the days before and can still be moved, and the way to do it. */
  late: readonly PlanTask[];
  onReplan: (() => void) | undefined;
}

export function DayTasks({ view: { plan, names, parts, today, onMark, late, onReplan }, day }: { view: PlanView; day: PlanDay }) {
  return (
    <>
      {day.exams.map((exam) => (
        <ExamLine key={exam.courseId} exam={exam} />
      ))}
      {day.tasks.length > 0 && (
        <ul className="divide-y divide-outline-variant">
          {day.tasks.map((task) => (
            <TaskRow
              key={task.task_id}
              planId={plan.plan_id}
              task={task}
              part={parts.get(task.task_id)}
              lecture={task.lecture_id ? names.get(task.lecture_id) : undefined}
              ahead={day.date > today}
              onMark={onMark}
              onReplan={late.includes(task) ? onReplan : undefined}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function ExamLine({ exam }: { exam: Exam }) {
  const { t } = useTranslation();
  const text = usePlanText();
  return (
    <p className="flex items-start gap-2 border-b border-outline-variant bg-accent-container px-4 py-3 text-body-lg font-medium text-on-accent-container last:rounded-b-[calc(var(--radius-md)-1px)] last:border-b-0 sm:px-6">
      <Icon name="calendarToday" className="mt-1" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{t('studyPlans.exams.on', { course: text.courses([exam]) })}</span>
    </p>
  );
}

/** Today: its exams and tasks, or when the next ones are. `coming`: the days after it. */
export function Today({ view, day, coming, heading: Heading, title }: { view: PlanView; day: PlanDay; coming: PlanDay[]; heading: 'h2' | 'h3'; title: string }) {
  const { t, i18n } = useTranslation();
  const text = usePlanText();
  const next = coming.find((other) => other.tasks.length > 0)?.date;
  const total = day.tasks.length;
  // The rows of today, so finishing one part of a split task is seen here at once.
  const done = day.tasks.filter((task) => task.completion_status === 'completed').length;
  return (
    <>
      <div className="px-4 py-3 sm:px-6">
        <div className="flex items-baseline justify-between gap-4">
          <Heading tabIndex={-1} data-today="" className="scroll-mt-24 font-headline text-headline-sm text-on-surface outline-none">
            {title}
          </Heading>
          {total > 0 && (
            <p className="relative shrink-0 text-body-md font-medium text-primary">
              {/* Beside the text, not in its line: nothing moves when it appears. */}
              {done === total && <Icon name="check" size={18} className="absolute -start-6 top-0.5" />}
              {t('studyPlans.today.count', { done, total })}
            </p>
          )}
        </div>
        <Facts facts={[formatDay(day.date, i18n.language, 'weekday'), total > 0 && text.duration(minutesOf(day.tasks))]} />
      </div>
      <div className="border-t border-outline-variant">
        <DayTasks view={view} day={day} />
        {!total && (
          <p className="px-4 py-5 text-body-lg text-on-surface-variant sm:px-6">
            {t('studyPlans.today.none')}{' '}
            {!next
              ? t('studyPlans.today.noMore')
              : next === addDays(day.date, 1)
                ? t('studyPlans.today.nextTomorrow')
                : t('studyPlans.today.next', { date: formatDay(next, i18n.language, 'weekday') })}
          </p>
        )}
      </div>
    </>
  );
}
