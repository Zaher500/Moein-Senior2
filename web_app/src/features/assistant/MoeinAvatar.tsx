import { cn } from '../../shared/lib/cn';
import { LogoMark } from '../../shared/ui/LogoMark';

/** Smaller on phones, where it stands above the answer. */
export const avatarOnPhones = 'max-sm:size-7 max-sm:[&_svg]:size-5';

/** The mark beside Moein's messages. `breathing`: it is preparing an answer (still with reduced motion). */
export function MoeinAvatar({ breathing = false, className }: { breathing?: boolean; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('relative flex size-9 shrink-0 items-center justify-center rounded-md bg-primary text-on-primary', className)}>
      {breathing && <span className="moein-halo absolute inset-0 rounded-md bg-primary" />}
      <LogoMark className={cn('relative size-6.5', breathing && 'moein-breathe')} />
    </span>
  );
}
