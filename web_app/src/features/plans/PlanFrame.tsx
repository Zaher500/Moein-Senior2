import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Icon, type IconName } from '../../shared/ui/Icon';
import { ProgressBar } from '../../shared/ui/ProgressBar';
import { Skeleton } from '../../shared/ui/Skeleton';
import type { PlanProgress } from './api';
import { allDone } from './planProgress';

/** The same width as the other pages. */
export const PAGE_CLASS = 'mx-auto flex w-full max-w-[70rem] flex-col gap-4 sm:gap-6';
export const CARD_CLASS = 'rounded-md border border-outline-variant bg-surface';

/** A page with one message: no plans, or not found. */
export function Notice({ icon, title, body, children }: { icon: IconName; title: string; body: string; children?: ReactNode }) {
  return (
    <div className={cn(CARD_CLASS, 'content-enter flex flex-col items-center gap-4 p-8 text-center sm:p-12')}>
      <span className="flex size-14 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
        <Icon name={icon} size={28} />
      </span>
      <h2 className="font-headline text-headline-md text-on-surface">{title}</h2>
      <p className="max-w-md text-balance text-body-lg text-on-surface-variant">{body}</p>
      {children}
    </div>
  );
}

export function Retry({ text, busy, onRetry }: { text: string; busy: boolean; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <Banner
      tone="error"
      action={
        <Button variant="secondary" size="sm" icon="refresh" loading={busy} onClick={onRetry}>
          {t('common.retry')}
        </Button>
      }
    >
      {text}
    </Banner>
  );
}

/** How many tasks are done. The bar glides when a task is marked; with less motion it moves at once. */
export function Progress({ progress, slim }: { progress: PlanProgress; slim?: boolean }) {
  const { t } = useTranslation();
  const count = allDone(progress) ? t('studyPlans.progress.done') : t('studyPlans.progress.count', { done: progress.completed_tasks, count: progress.total_tasks });
  return (
    <div className="flex w-full flex-col gap-1.5">
      <div className={cn('flex items-baseline justify-between gap-4', slim ? 'text-label-md' : 'text-body-lg')}>
        <span className={slim ? 'text-on-surface-variant' : 'text-on-surface'}>{count}</span>
        <span className="font-medium text-primary">{t('studyPlans.progress.percentage', { percentage: Math.floor(progress.completion_percentage) })}</span>
      </div>
      <ProgressBar label={count} value={progress.completion_percentage} height={slim ? 'h-1.5' : 'h-2'} className="[&>div]:duration-[calc(var(--motion-enter)*2)] [&>div]:ease-enter" />
    </div>
  );
}

/**
 * Short facts with a dot between them. Each has its dot before it, and the first of every line has it outside the
 * edge, where it is cut off: so no line starts or ends with a dot, wherever it breaks.
 */
export function Facts({ facts, className }: { facts: readonly ReactNode[]; className?: string }) {
  return (
    <span className={cn('block overflow-x-clip text-body-md text-on-surface-variant', className)}>
      <span className="-ms-4 flex flex-wrap">
        {facts.filter(Boolean).map((fact, i) => (
          <span key={i} data-fact className="relative ps-4 [overflow-wrap:anywhere] before:absolute before:start-0 before:w-4 before:text-center before:content-['·']">
            {fact}
          </span>
        ))}
      </span>
    </span>
  );
}

/** While the plans are loading: as high as what comes. */
export function PlanSkeleton({ label }: { label: string }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-4 sm:gap-6">
      <span role="status" className="sr-only">
        {label}
      </span>
      <div className="-mb-1 flex h-11 justify-end">
        <Skeleton className="h-full w-32" />
      </div>
      <div className={cn(CARD_CLASS, 'flex flex-col gap-4 p-4 sm:p-6')}>
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-6 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
      <div className={cn(CARD_CLASS, 'min-h-[60dvh] p-4 sm:p-6')}>
        <TodaySkeleton />
      </div>
    </div>
  );
}

export function TodaySkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <Skeleton className="h-7 w-32" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-20 w-full" />
      ))}
    </div>
  );
}
