import { cn } from '../lib/cn';

interface ProgressBarProps {
  /** 0–100. Leave undefined when the amount is unknown (something then travels along the bar). */
  value?: number;
  /** Accessible name, e.g. "Uploading lecture.pdf". */
  label: string;
  /** Not in className: two heights there, and the thicker one wins. */
  height?: 'h-1' | 'h-1.5' | 'h-2';
  className?: string;
}

/** Thin progress bar. It fills from the inline start, so from the right in Arabic. */
export function ProgressBar({ value, label, height = 'h-2', className }: ProgressBarProps) {
  const known = value !== undefined && Number.isFinite(value);
  const percent = known ? Math.min(100, Math.max(0, value)) : undefined;
  return (
    <div
      role="progressbar"
      aria-label={label}
      // Without a value it has no range either: "busy", not "0 of 100".
      {...(percent !== undefined && { 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(percent) })}
      className={cn('relative w-full overflow-hidden rounded-full bg-surface-container-high', height, className)}
    >
      {percent !== undefined ? (
        <div className="h-full rounded-full bg-primary transition-[width] duration-(--motion-state) ease-state" style={{ width: `${percent}%` }} />
      ) : (
        <>
          <div className="bar-rest h-full bg-primary" />
          <div className="bar-travel absolute inset-y-0 start-0 w-2/5 rounded-full bg-primary" />
        </>
      )}
    </div>
  );
}
