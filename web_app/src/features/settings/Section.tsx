import type { ReactNode, Ref } from 'react';
import { cn } from '../../shared/lib/cn';
import { Button } from '../../shared/ui/Button';

const CARD = 'divide-y divide-outline-variant rounded-md border border-outline-variant bg-surface';

/** A group of rows in one card, with its name above. */
export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="font-headline text-headline-sm text-on-surface">
        {title}
      </h2>
      <div className={CARD}>{children}</div>
    </section>
  );
}

const ROW = 'flex min-h-17 items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6';

interface RowProps {
  /** `${id}-label` names the row, `${id}-button` is its button. */
  id: string;
  label: string;
  /** What it is now. */
  children?: ReactNode;
  action: string;
  onAction: () => void;
  danger?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/** One thing that can be changed: what it is, how it is now, and one button. */
export function Row({ id, label, children, action, onAction, danger, ref }: RowProps) {
  return (
    <div className={ROW}>
      <div className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:gap-4">
        <span id={`${id}-label`} className="shrink-0 text-label-lg text-on-surface sm:w-44">
          {label}
        </span>
        {children && <div className="min-w-0 text-body-md text-on-surface-variant [overflow-wrap:anywhere]">{children}</div>}
      </div>
      {/* Named "Edit Username": "Edit" alone is there three times. "Delete my account" says it all. */}
      <Button
        ref={ref}
        id={`${id}-button`}
        aria-labelledby={danger ? undefined : `${id}-button ${id}-label`}
        variant="secondary"
        onClick={onAction}
        className={cn('min-h-11 min-w-20 shrink-0', danger && 'text-error!')}
      >
        {action}
      </Button>
    </div>
  );
}

/** A row with a control of its own, which says its name to screen readers itself. */
export function ControlRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={cn(ROW, 'flex-wrap')}>
      <span aria-hidden="true" className="text-label-lg text-on-surface">
        {label}
      </span>
      {children}
    </div>
  );
}

/** A card of its own at the end of the page, without a name above. */
export function LoneRow(props: RowProps) {
  return (
    <section aria-labelledby={`${props.id}-label`} className={CARD}>
      <Row {...props} />
    </section>
  );
}
