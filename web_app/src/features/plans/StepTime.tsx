import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { onlyDigits } from '../../shared/lib/digits';
import { TextField } from '../../shared/ui/TextField';
import { changeCourse, MAX_MINUTES, MIN_MINUTES, startOf, timeProblems, type PlanDraft } from './draft';
import type { Level } from './newPlanApi';
import { CARD_CLASS } from './PlanFrame';
import { addDays, formatDay } from './planDates';
import { usePlanText } from './planText';

const QUICK_MINUTES = [60, 120, 180, 240];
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
  const written = (date: string) => formatDay(date, i18n.language, 'weekday');
  return (
    <>
      <h2 tabIndex={-1} className="font-headline text-headline-md text-on-surface outline-none">
        {t('newPlan.time.title')}
      </h2>
      <section className={cn(CARD_CLASS, 'grid gap-6 p-4 sm:p-6 md:grid-cols-2')}>
        <DateField
          label={t('newPlan.time.start')}
          value={start}
          min={today}
          written={start === today ? t('newPlan.time.today', { date: written(start) }) : start && written(start)}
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
              value={course.exam}
              min={addDays(start || today, 1)}
              written={course.exam && `${written(course.exam)} (${text.daysLeft(course.exam, today)})`}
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

interface DateFieldProps {
  label: string;
  value: string;
  min: string;
  /** The date in words, in the language of the app: the field itself follows the language of the browser. */
  written: string;
  error: string | undefined;
  onChange: (value: string) => void;
}

function DateField({ label, value, min, written, error, onChange }: DateFieldProps) {
  return (
    <div>
      <TextField type="date" label={label} value={value} min={min} max="2099-12-31" error={error} className="[&_input]:min-h-12 [&_input]:text-start" onChange={(event) => onChange(event.target.value)} />
      {/* The line is always there, so nothing moves when a date is chosen. */}
      {!error && <p className="mt-1.5 min-h-5 text-body-sm text-on-surface-variant">{written}</p>}
    </div>
  );
}

function DailyTime({ minutes, error, onChange }: { minutes: number; error: boolean; onChange: (minutes: number) => void }) {
  const { t } = useTranslation();
  const text = usePlanText();
  const [own, setOwn] = useState(!QUICK_MINUTES.includes(minutes));
  // As they are typed: "75" minutes stay "75", and an empty field stays empty.
  const [typed, setTyped] = useState(() => ({ hours: String(Math.floor(minutes / 60)), minutes: String(minutes % 60) }));
  const type = (change: Partial<typeof typed>) => {
    const next = { ...typed, ...change };
    setTyped(next);
    onChange(Number(next.hours) * 60 + Number(next.minutes));
  };
  const errorId = useId();
  const field = (name: 'hours' | 'minutes') => (
    <TextField
      label={t(`newPlan.time.${name}`)}
      inputMode="numeric"
      autoComplete="off"
      maxLength={name === 'hours' ? 2 : 4}
      value={typed[name]}
      aria-invalid={error || undefined}
      aria-describedby={errorId}
      className="flex-1 [&_input]:min-h-12"
      onChange={(event) => type({ [name]: onlyDigits(event.target.value) })}
    />
  );
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Choices
        legend={t('newPlan.time.daily')}
        columns="grid-cols-3 sm:grid-cols-5"
        wideLast
        options={[...QUICK_MINUTES.map((value) => ({ value, label: text.duration(value) })), { value: 0, label: t('newPlan.time.own') }]}
        value={own ? 0 : minutes}
        onChange={(value) => {
          setOwn(!value);
          if (value) onChange(value);
          else setTyped({ hours: String(Math.floor(minutes / 60)), minutes: String(minutes % 60) });
        }}
      />
      {own && (
        <div className="content-enter">
          <div className="flex gap-3">
            {field('hours')}
            {field('minutes')}
          </div>
          <p id={errorId} className={cn('mt-1.5 text-body-sm', error ? 'text-error' : 'text-on-surface-variant')}>
            {error || minutes < MIN_MINUTES || minutes > MAX_MINUTES ? t('newPlan.time.range') : t('newPlan.time.perDay', { time: text.duration(minutes) })}
          </p>
        </div>
      )}
    </div>
  );
}

interface ChoicesProps<T> {
  legend: string;
  columns: string;
  /** On phones the last one takes the rest of its row. */
  wideLast?: boolean;
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}

/** One of a few, all in sight. Native radio buttons, so the arrow keys work. */
function Choices<T extends string | number>({ legend, columns, wideLast, options, value, onChange }: ChoicesProps<T>) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-label-md text-on-surface">{legend}</legend>
      <div className={cn('grid gap-2', columns)}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <label
              key={option.value}
              className={cn(
                wideLast && 'last:col-span-2 sm:last:col-span-1',
                'focus-ring-within relative flex min-h-12 cursor-pointer items-center justify-center rounded-md border px-1.5 py-1.5 text-center text-label-lg transition-colors duration-(--motion-state) ease-state',
                selected ? 'border-primary bg-primary-container text-on-primary-container' : 'border-outline bg-surface text-on-surface hover:bg-surface-container-low',
              )}
            >
              <input type="radio" className="sr-only scroll-my-32" name={name} checked={selected} onChange={() => onChange(option.value)} />
              {option.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
