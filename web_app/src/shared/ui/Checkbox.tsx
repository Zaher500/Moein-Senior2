import type { InputHTMLAttributes, ReactNode, Ref } from 'react';
import { cn } from '../lib/cn';
import { Icon } from './Icon';

interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

/** Native checkbox (keyboard + screen reader behaviour for free) with a token-styled box. */
export function Checkbox({ label, className, disabled, ...inputProps }: CheckboxProps) {
  return (
    <label
      className={cn(
        'inline-flex items-center gap-2.5 text-body-md text-on-surface',
        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
        className,
      )}
    >
      <span className="relative inline-flex size-5 shrink-0">
        <input
          type="checkbox"
          disabled={disabled}
          className={cn(
            'peer size-5 appearance-none rounded-sm border border-outline bg-surface',
            'transition-colors duration-(--motion-state) ease-state checked:border-primary checked:bg-primary',
          )}
          {...inputProps}
        />
        <Icon
          name="check"
          size={16}
          className="pointer-events-none absolute inset-0.5 hidden text-on-primary peer-checked:block"
        />
      </span>
      {label}
    </label>
  );
}
