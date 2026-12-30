import { useId } from 'react';
import { cn } from '../lib/cn';
import { Icon, type IconName } from './Icon';

interface Option<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

interface SegmentedControlProps<T extends string> {
  legend: string;
  options: ReadonlyArray<Option<T>>;
  value: T;
  onChange: (value: T) => void;
  /** Hide the legend visually (it stays available to screen readers). */
  hideLegend?: boolean;
  name?: string;
}

/** A radio group drawn as connected buttons. Native radios give arrow-key navigation. */
export function SegmentedControl<T extends string>({
  legend,
  options,
  value,
  onChange,
  hideLegend,
  name,
}: SegmentedControlProps<T>) {
  const autoName = useId();
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className={cn('mb-1.5 text-label-md text-on-surface', hideLegend && 'sr-only')}>{legend}</legend>
      <div className="inline-flex w-fit gap-1 rounded-md border border-outline bg-surface p-1">
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <label
              key={option.value}
              className={cn(
                'focus-ring-within inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-label-md',
                'transition-colors duration-(--motion-state) ease-state',
                selected ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-surface-container hover:text-on-surface',
              )}
            >
              <input
                type="radio"
                className="sr-only"
                name={name ?? autoName}
                value={option.value}
                checked={selected}
                onChange={() => onChange(option.value)}
              />
              {/* On phones only the words, so each stays on one line, beside the name of the control (Settings). */}
              {option.icon && <Icon name={option.icon} size={18} className="max-sm:hidden" />}
              {option.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
