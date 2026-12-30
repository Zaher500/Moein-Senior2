import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { onlyDigits } from '../../shared/lib/digits';
import { TextField } from '../../shared/ui/TextField';
import { Fold } from '../../shared/ui/Fold';
import { MAX_MINUTES, MIN_MINUTES } from './planTime';
import { usePlanText } from './planText';

const QUICK_MINUTES = [60, 120, 180, 240];
const asTyped = (minutes: number) => ({ hours: String(Math.floor(minutes / 60)), minutes: String(minutes % 60) });

/** How long to study each day: a few usual times, or one's own. */
export function DailyTime({ minutes, error, onChange }: { minutes: number; error: boolean; onChange: (minutes: number) => void }) {
  const { t } = useTranslation();
  const text = usePlanText();
  const [own, setOwn] = useState(!QUICK_MINUTES.includes(minutes));
  // As they are typed: "75" minutes stay "75", and an empty field stays empty.
  const [typed, setTyped] = useState(() => asTyped(minutes));
  // Changed from outside (a suggestion was taken): shown like a time that was there from the start.
  if (own ? Number(typed.hours) * 60 + Number(typed.minutes) !== minutes : !QUICK_MINUTES.includes(minutes)) {
    setOwn(!QUICK_MINUTES.includes(minutes));
    setTyped(asTyped(minutes));
  }
  const type = (change: Partial<typeof typed>) => {
    const next = { ...typed, ...change };
    setTyped(next);
    onChange(Number(next.hours) * 60 + Number(next.minutes));
  };
  const errorId = useId();
  const field = (name: 'hours' | 'minutes') => (
    <TextField
      label={t(`studyPlans.daily.${name}`)}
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
        legend={t('studyPlans.daily.daily')}
        columns="grid-cols-3 sm:grid-cols-5"
        wideLast
        options={[...QUICK_MINUTES.map((value) => ({ value, label: text.duration(value) })), { value: 0, label: t('studyPlans.daily.own') }]}
        value={own ? 0 : minutes}
        onChange={(value) => {
          setOwn(!value);
          if (value) onChange(value);
          else setTyped(asTyped(minutes));
        }}
      />
      {/* Folded it takes no room, nor the space before it. Its sides leave room for the focus ring. */}
      <Fold open={own} className="-mx-1 -mt-3">
        <div className="px-1 pt-3">
          <div className="flex gap-3">
            {field('hours')}
            {field('minutes')}
          </div>
          <p id={errorId} className={cn('mt-1.5 text-body-sm', error ? 'text-error' : 'text-on-surface-variant')}>
            {error || minutes < MIN_MINUTES || minutes > MAX_MINUTES ? t('studyPlans.daily.range') : t('studyPlans.daily.perDay', { time: text.duration(minutes) })}
          </p>
        </div>
      </Fold>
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
export function Choices<T extends string | number>({ legend, columns, wideLast, options, value, onChange }: ChoicesProps<T>) {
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
