import { cn } from '../lib/cn';

/** Placeholder block. Mark the surrounding region aria-busy="true" while loading. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse rounded-sm bg-surface-container-high', className)} />;
}
