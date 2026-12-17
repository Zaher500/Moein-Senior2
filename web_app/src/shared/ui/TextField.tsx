import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';
import { cn } from '../lib/cn';

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string;
  hint?: string;
  /** Shown under the field and linked with aria-describedby; also sets aria-invalid. */
  error?: string;
  /** Text shown after the label for optional fields, e.g. "optional". */
  optionalText?: string;
  /** Element placed inside the field at the end side (e.g. the password toggle). */
  endSlot?: ReactNode;
  id?: string;
  ref?: Ref<HTMLInputElement>;
}

/** Input border uses `outline` (≥ 3:1 against surfaces, WCAG 1.4.11), not the lighter `outline-variant`. */
export function TextField({ label, hint, error, optionalText, endSlot, id, className, ...inputProps }: TextFieldProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={inputId} className="text-label-md text-on-surface">
        {label}
        {optionalText && <span className="ms-1 text-on-surface-variant">({optionalText})</span>}
      </label>
      <div className="relative flex items-center">
        <input
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(
            'w-full rounded-md border bg-surface px-3.5 py-2.5 text-body-md text-on-surface',
            'placeholder:text-on-surface-variant transition-colors duration-(--motion-state) ease-state',
            'disabled:cursor-not-allowed disabled:bg-surface-container disabled:opacity-70',
            error ? 'border-error' : 'border-outline focus:border-primary',
            endSlot ? 'pe-11' : undefined,
          )}
          {...inputProps}
        />
        {endSlot && <div className="absolute end-1.5 flex items-center">{endSlot}</div>}
      </div>
      {error && (
        <p id={errorId} className="text-body-sm text-error">
          {error}
        </p>
      )}
      {hint && (
        <p id={hintId} className="text-body-sm text-on-surface-variant">
          {hint}
        </p>
      )}
    </div>
  );
}
