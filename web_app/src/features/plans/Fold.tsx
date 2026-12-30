import type { ReactNode } from 'react';
import { cn } from '../../shared/lib/cn';

/** Opens and closes gently. A browser that cannot animate to "auto" (interpolate-size) does it at once. */
export function Fold({ open, id, className, children }: { open: boolean; id?: string; className?: string; children: ReactNode }) {
  return (
    <div id={id} className={cn('overflow-hidden transition-[height,visibility] duration-(--motion-enter) ease-state [interpolate-size:allow-keywords]', open ? 'h-auto' : 'invisible h-0', className)}>
      {children}
    </div>
  );
}
