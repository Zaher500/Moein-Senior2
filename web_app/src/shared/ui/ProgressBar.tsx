import { cn } from '../lib/cn';

interface ProgressBarProps {
  /** 0–100. Leave undefined when the amount is unknown (the bar then pulses). */
  value?: number;
  /** Accessible name, e.g. "Uploading lecture.pdf". */
  label: string;
  className?: string;
}

/** Thin progress bar. It fills from the inline start, so from the right in Arabic. */
export function ProgressBar({ value, label, className }: ProgressBarProps) {
  const known = value !== undefined && Number.isFinite(value);
  const percent = known ? Math.min(100, Math.max(0, Math.round(value))) : undefined;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn('h-2 w-full overflow-hidden rounded-full bg-surface-container-high', className)}
    >
      <div
        className={cn(
          'h-full rounded-full bg-primary',
          known ? 'transition-[width] duration-(--motion-state) ease-state' : 'w-full animate-pulse opacity-60',
        )}
        style={known ? { width: `${percent}%` } : undefined}
      />
    </div>
  );
}
