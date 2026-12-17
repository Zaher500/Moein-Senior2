import { useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { cn } from '../../shared/lib/cn';
import { onlyDigits } from '../../shared/lib/digits';

export const OTP_LENGTH = 6;

interface OtpInputProps {
  digits: string[];
  onChange: (digits: string[]) => void;
  /** Called once all six digits are filled by typing or pasting. */
  onComplete?: (code: string) => void;
  groupLabel: string;
  /** Accessible label for box i (0-based), e.g. "Digit 3 of 6". */
  digitLabel: (index: number) => string;
  disabled?: boolean;
  /** While a code is being checked: no edits, but the boxes keep focus (disabled would drop it). */
  readOnly?: boolean;
  invalid?: boolean;
  describedBy?: string;
  /** Box i gets the id `<id>-<i>`, so the page can focus the first box with `<id>-0`. */
  id: string;
}

/**
 * Six one-digit boxes. Codes are always left-to-right (dir="ltr"), also in Arabic.
 * Accepts Arabic-Indic digits, auto-advances, Backspace goes back, and pasting a code
 * (even with spaces or dashes) fills every box.
 */
export function OtpInput({
  digits,
  onChange,
  onComplete,
  groupLabel,
  digitLabel,
  disabled,
  readOnly,
  invalid,
  describedBy,
  id,
}: OtpInputProps) {
  const inputs = useRef<Array<HTMLInputElement | null>>([]);

  const focusBox = (index: number) => {
    const box = inputs.current[Math.max(0, Math.min(OTP_LENGTH - 1, index))];
    box?.focus();
    box?.select();
  };

  const commit = (next: string[], focusIndex: number) => {
    onChange(next);
    focusBox(focusIndex);
    if (next.every((d) => d !== '') && next.join('') !== digits.join('')) onComplete?.(next.join(''));
  };

  /** Writes `value` starting at `start`; used for typing, paste and SMS/OS autofill. */
  const fillFrom = (start: number, value: string) => {
    if (readOnly) return;
    const incoming = onlyDigits(value).slice(0, OTP_LENGTH);
    if (!incoming) return;
    // A full code always fills from the first box, wherever the cursor is.
    const from = incoming.length === OTP_LENGTH ? 0 : start;
    const next = [...digits];
    for (let i = 0; i < incoming.length && from + i < OTP_LENGTH; i += 1) next[from + i] = incoming[i];
    commit(next, Math.min(from + incoming.length, OTP_LENGTH - 1));
  };

  const onKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace') {
      event.preventDefault();
      if (readOnly) return;
      const next = [...digits];
      if (next[index]) {
        next[index] = '';
        onChange(next);
      } else if (index > 0) {
        next[index - 1] = '';
        onChange(next);
        focusBox(index - 1);
      }
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focusBox(index - 1); // the group is LTR in both languages
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      focusBox(index + 1);
    }
  };

  const onPaste = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    fillFrom(index, event.clipboardData.getData('text'));
  };

  return (
    <div role="group" aria-label={groupLabel} dir="ltr" className="grid grid-cols-6 gap-2.5">
      {digits.map((digit, index) => (
        <input
          key={index}
          id={`${id}-${index}`}
          ref={(el) => {
            inputs.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          // maxLength stays off: OS autofill types the whole code into the first box.
          value={digit}
          disabled={disabled}
          readOnly={readOnly}
          aria-label={digitLabel(index)}
          aria-invalid={invalid || undefined}
          // On every box (not the group): screen readers read it for the focused field.
          aria-describedby={describedBy}
          onChange={(event) => {
            const value = event.target.value;
            if (value === '') {
              // Some mobile keyboards delete without a Backspace keydown.
              const next = [...digits];
              next[index] = '';
              onChange(next);
              return;
            }
            // Typing into a filled box: keep only the new character(s).
            fillFrom(index, digit ? value.replace(digit, '') || value : value);
          }}
          onKeyDown={(event) => onKeyDown(index, event)}
          onPaste={(event) => onPaste(index, event)}
          onFocus={(event) => event.target.select()}
          className={cn(
            'h-12 w-full rounded-md border bg-surface text-center font-headline text-headline-md text-on-surface tabular-nums',
            'transition-colors duration-(--motion-state) ease-state disabled:cursor-not-allowed disabled:bg-surface-container disabled:opacity-70',
            invalid ? 'border-error' : digit ? 'border-primary' : 'border-outline focus:border-primary',
          )}
        />
      ))}
    </div>
  );
}
