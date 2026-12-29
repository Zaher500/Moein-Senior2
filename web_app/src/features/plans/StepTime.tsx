import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { DateField } from '../../shared/ui/DateField';
import { Choices, DailyTime } from './DailyTime';
import { changeCourse, startOf, timeProblems, type PlanDraft } from './draft';
import type { Level } from './newPlanApi';
import { CARD_CLASS } from './PlanFrame';
import { addDays, formatDay } from './planDates';
import { usePlanText } from './planText';

const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced'];

interface StepTimeProps {
  draft: PlanDraft;
  today: string;
  /** "Next" was pressed though something is missing: say what, beside each field. */
  complain: boolean;
  onChange: (draft: PlanDraft) => void;
}

export function StepTime({ draft, today, complain, onChange }: StepTimeProps) {
  const { t, i18n } = useTranslation();
  const text = usePlanText();
  const problems = complain ? timeProblems(draft, today) : null;
  const start = startOf(draft, today);
  return (
    <>
      <h2 tabIndex={-1} className="font-headline text-headline-md text-on-surface outline-none">
        {t('newPlan.time.title')}
      </h2>
      <section className={cn(CARD_CLASS, 'grid gap-6 p-4 sm:p-6 md:grid-cols-2')}>
        <DateField
          label={t('newPlan.time.start')}
          value={start}
          today={today}
          min={today}
          minNote={t('newPlan.time.startNote')}
          hint={start && text.daysLeft(start, today)}
          error={problems?.start && t(`newPlan.time.startProblems.${problems.start}`)}
          onChange={(value) => onChange({ ...draft, start: value === today ? null : value })}
        />
        <DailyTime minutes={draft.minutes} error={!!problems?.minutes} onChange={(minutes) => onChange({ ...draft, minutes })} />
      </section>
      <div>
        <h3 className="font-headline text-headline-sm text-on-surface">{t('newPlan.time.exams')}</h3>
        <p className="mt-1 text-body-md text-on-surface-variant">{t('newPlan.time.examsHint')}</p>
      </div>
      {draft.courses.map((course) => {
        const problem = problems?.exams.get(course.id);
        return (
          <section key={course.id} aria-label={course.name} data-course={course.id} className={cn(CARD_CLASS, 'grid gap-4 p-4 sm:p-6 md:grid-cols-2 md:gap-6')}>
            <h4 className="text-body-lg font-medium text-on-surface [overflow-wrap:anywhere] md:col-span-2">
              <bdi>{course.name}</bdi>
            </h4>
            <DateField
              label={t('newPlan.time.exam')}
              title={t('studyPlans.exams.on', { course: `\u2068${course.name}\u2069` })}
              value={course.exam}
              today={today}
              min={addDays(start || today, 1)}
              minNote={t('newPlan.time.examNote', { date: formatDay(start || today, i18n.language, 'short') })}
              hint={course.exam && text.daysLeft(course.exam, today)}
              error={problem && t(`newPlan.time.examProblems.${problem}`)}
              onChange={(exam) => onChange(changeCourse(draft, course.id, { exam }))}
            />
            <Choices
              legend={t('newPlan.time.level')}
              columns="grid-cols-3"
              options={LEVELS.map((level) => ({ value: level, label: t(`newPlan.levels.${level}`) }))}
              value={course.level}
              onChange={(level) => onChange(changeCourse(draft, course.id, { level }))}
            />
          </section>
        );
      })}
    </>
  );
}
